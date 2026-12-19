import { afterEach, describe, expect, it, vi } from "vitest";
import type { NekoteApiClient } from "../src/api/client";
import { networkError } from "../src/protocol/errors";
import type {
  BlobUploadResponse,
  MissingBlob,
  PushBeginResponse,
  PushConfirmResponse,
  PushFinalizeResponse,
  PushMode,
  PushStatusResponse,
  SyncManifest,
} from "../src/protocol/types";
import { buildSyncManifest } from "../src/sync/manifest";
import {
  PushModeMismatchError,
  PushUploadError,
  resumePush,
  runPush,
  type PushDeps,
  type PushInput,
  type PushProgress,
} from "../src/sync/push";
import { catchApiError } from "./support/api";
import {
  apiError,
  beginResponse,
  enqueued,
  statusResponse,
  take,
  MANIFEST_HASH,
  PUSH_ID,
} from "./support/push-fixtures";

function missingBlob(sha256: string, bytes = 1024): MissingBlob {
  return { sha256, kind: "markdown", bytes };
}

function verifying(retryAfter = 30): PushFinalizeResponse {
  return {
    pushId: PUSH_ID,
    state: "verifying",
    verification: { cursor: 500, verifiedEntryCount: 500, entryCount: 1200, retryAfter },
  };
}

function pushInput(mode: PushMode = "full"): PushInput {
  return {
    manifest: buildSyncManifest({
      vaultId: "vault-8f3a2b1c9d0e",
      contentRoot: "blog",
      baseRevision: 12,
      mode,
      entries: [],
    }),
    manifestHash: MANIFEST_HASH,
  };
}

/** `mode`を知らない古いサーバーの応答 */
function beginWithoutMode(): PushBeginResponse {
  const begin: Partial<PushBeginResponse> = beginResponse();
  delete begin.mode;
  return begin as PushBeginResponse;
}

interface FinalizeInput {
  pushId: string;
  manifestHash: string;
  baseRevision: number;
}

interface HarnessOptions {
  begin?: (PushBeginResponse | Error)[];
  finalize?: (PushFinalizeResponse | Error)[];
  status?: (PushStatusResponse | Error)[];
  confirm?: (begin: PushBeginResponse) => boolean;
  signal?: AbortSignal;
  /** upload 1件ごとに呼ぶhook（送信の途中で中断させるのに使う） */
  onUpload?: (sha256: string) => void;
  /** sleepの直前に呼ぶhook（待機中の中断を再現する） */
  onSleep?: () => void;
  /** sleep 1回で進める仮想時間（ミリ秒）。既定は要求された時間そのもの */
  advanceMsPerSleep?: number;
}

interface Harness {
  deps: PushDeps;
  /** 呼ばれた順序。`runPush`の契約はこの並びで確かめる */
  calls: string[];
  sleeps: number[];
  progress: PushProgress[];
  startedPushIds: string[];
  manifests: SyncManifest[];
  finalizeInputs: FinalizeInput[];
  uploaded: string[];
}

function createHarness(options: HarnessOptions = {}): Harness {
  const calls: string[] = [];
  const sleeps: number[] = [];
  const progress: PushProgress[] = [];
  const startedPushIds: string[] = [];
  const manifests: SyncManifest[] = [];
  const finalizeInputs: FinalizeInput[] = [];
  const uploaded: string[] = [];

  const beginQueue = [...(options.begin ?? [])];
  const finalizeQueue = [...(options.finalize ?? [])];
  const statusQueue = [...(options.status ?? [])];

  // 待ち時間の実測はしない。sleepが仮想時計を進め、pollの上限判定だけを再現する
  const clock = { now: 1_700_000_000_000 };
  vi.spyOn(Date, "now").mockImplementation(() => clock.now);

  const client = {
    beginPush: async (manifest: SyncManifest): Promise<PushBeginResponse> => {
      calls.push("beginPush");
      manifests.push(manifest);
      return take(beginQueue, "beginPush");
    },
    confirmPush: async (input: {
      pushId: string;
      manifestHash: string;
    }): Promise<PushConfirmResponse> => {
      calls.push(`confirmPush:${input.pushId}`);
      return {
        pushId: input.pushId,
        state: "confirmed",
        reservedBlobCount: 0,
        reservedBlobBytes: 0,
        expiresAt: "2026-09-01T00:30:00.000Z",
      };
    },
    uploadBlob: async (input: {
      pushId: string;
      sha256: string;
      bytes: ArrayBuffer;
    }): Promise<BlobUploadResponse> => {
      calls.push(`uploadBlob:${input.sha256}`);
      uploaded.push(input.sha256);
      options.onUpload?.(input.sha256);
      return { sha256: input.sha256, bytes: input.bytes.byteLength, blobGen: 1, state: "live" };
    },
    finalizePush: async (input: FinalizeInput): Promise<PushFinalizeResponse> => {
      calls.push(`finalizePush:${input.pushId}`);
      finalizeInputs.push(input);
      return take(finalizeQueue, "finalizePush");
    },
    getPushStatus: async (pushId: string): Promise<PushStatusResponse> => {
      calls.push(`getPushStatus:${pushId}`);
      return take(statusQueue, "getPushStatus");
    },
  };

  const deps: PushDeps = {
    client: client as unknown as NekoteApiClient,
    loadBlob: async (sha256) => {
      calls.push(`loadBlob:${sha256}`);
      return new ArrayBuffer(4);
    },
    confirm: async (begin) => {
      calls.push("confirm");
      return options.confirm?.(begin) ?? true;
    },
    report: (value) => progress.push(value),
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      options.onSleep?.();
      clock.now += options.advanceMsPerSleep ?? milliseconds;
    },
    onPushStarted: (begin) => {
      calls.push(`onPushStarted:${begin.pushId}`);
      startedPushIds.push(begin.pushId);
    },
    signal: options.signal ?? new AbortController().signal,
  };

  return { deps, calls, sleeps, progress, startedPushIds, manifests, finalizeInputs, uploaded };
}

async function catchUploadError(run: () => Promise<unknown>): Promise<PushUploadError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(PushUploadError);
    return error as PushUploadError;
  }
  throw new Error("PushUploadErrorが投げられませんでした。");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runPush: 正常系", () => {
  it("begin → confirm → 1件ずつupload → finalize → statusの順に進み、appliedを返す", async () => {
    const harness = createHarness({
      begin: [
        beginResponse({
          confirmationRequired: true,
          missingBlobs: [missingBlob("sha-a"), missingBlob("sha-b")],
        }),
      ],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
    expect(harness.calls).toEqual([
      "beginPush",
      `onPushStarted:${PUSH_ID}`,
      "confirm",
      `confirmPush:${PUSH_ID}`,
      "loadBlob:sha-a",
      "uploadBlob:sha-a",
      "loadBlob:sha-b",
      "uploadBlob:sha-b",
      `finalizePush:${PUSH_ID}`,
      `getPushStatus:${PUSH_ID}`,
    ]);
  });

  it("finalizeにはbeginのbaseRevisionと走査したmanifestHashを渡す", async () => {
    const harness = createHarness({
      begin: [beginResponse({ baseRevision: 7 })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    await runPush(harness.deps, pushInput());

    expect(harness.finalizeInputs).toEqual([
      { pushId: PUSH_ID, manifestHash: MANIFEST_HASH, baseRevision: 7 },
    ]);
  });

  it("onPushStartedはbeginの直後に1回だけ呼ばれ、原本を送る前にpushIdを渡す", async () => {
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a")] })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    await runPush(harness.deps, pushInput());

    expect(harness.startedPushIds).toEqual([PUSH_ID]);
    expect(harness.calls.indexOf(`onPushStarted:${PUSH_ID}`)).toBe(1);
    expect(harness.calls.indexOf(`onPushStarted:${PUSH_ID}`)).toBeLessThan(
      harness.calls.indexOf("uploadBlob:sha-a"),
    );
  });
});

describe("runPush: modeの照合", () => {
  it.each(["full", "partial"] as const)("manifestの%sをそのままbeginPushへ渡す", async (mode) => {
    const harness = createHarness({
      begin: [beginResponse({ mode })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    await runPush(harness.deps, pushInput(mode));

    expect(harness.manifests.map((manifest) => manifest.mode)).toEqual([mode]);
  });

  it("begin応答のmodeが送ったmodeと違えば、confirmPushもonPushStartedも呼ばずに投げる", async () => {
    const harness = createHarness({ begin: [beginResponse({ mode: "full" })] });

    await expect(runPush(harness.deps, pushInput("partial"))).rejects.toBeInstanceOf(
      PushModeMismatchError,
    );
    expect(harness.calls).toEqual(["beginPush"]);
    expect(harness.startedPushIds).toEqual([]);
  });

  it("begin応答にmodeが無ければ（modeを知らない古いサーバー）投げる", async () => {
    const harness = createHarness({ begin: [beginWithoutMode()] });

    await expect(runPush(harness.deps, pushInput("partial"))).rejects.toBeInstanceOf(
      PushModeMismatchError,
    );
    expect(harness.calls).toEqual(["beginPush"]);
    expect(harness.startedPushIds).toEqual([]);
  });

  it("blobs_incomplete後の再beginでもmodeを照合する", async () => {
    const harness = createHarness({
      begin: [
        beginResponse({ mode: "partial", missingBlobs: [missingBlob("sha-a")] }),
        beginResponse({ mode: "full" }),
      ],
      finalize: [apiError("blobs_incomplete")],
    });

    await expect(runPush(harness.deps, pushInput("partial"))).rejects.toBeInstanceOf(
      PushModeMismatchError,
    );
    expect(harness.calls).toEqual([
      "beginPush",
      `onPushStarted:${PUSH_ID}`,
      `confirmPush:${PUSH_ID}`,
      "loadBlob:sha-a",
      "uploadBlob:sha-a",
      `finalizePush:${PUSH_ID}`,
      "beginPush",
    ]);
    expect(harness.startedPushIds).toEqual([PUSH_ID]);
  });
});

describe("runPush: 追加確認", () => {
  it("confirmationRequiredで断ると、confirmPushもuploadBlobも呼ばずにcancelledになる", async () => {
    const harness = createHarness({
      begin: [beginResponse({ confirmationRequired: true, missingBlobs: [missingBlob("sha-a")] })],
      confirm: () => false,
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.calls).toEqual(["beginPush", `onPushStarted:${PUSH_ID}`, "confirm"]);
  });

  it("confirmationRequiredでなければconfirmを呼ばずに進む", async () => {
    const harness = createHarness({
      begin: [beginResponse({ confirmationRequired: false })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.calls).not.toContain("confirm");
  });

  it("requireConfirmationなら、サーバーが求めなくてもconfirmを呼び、断ればcancelledになる", async () => {
    const harness = createHarness({
      begin: [beginResponse({ confirmationRequired: false })],
      confirm: () => false,
    });

    const outcome = await runPush(harness.deps, { ...pushInput(), requireConfirmation: true });

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.calls).toEqual(["beginPush", `onPushStarted:${PUSH_ID}`, "confirm"]);
  });
});

describe("runPush: 原本の送信", () => {
  it("不足blobが0件ならuploadBlobを呼ばない", async () => {
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [] })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
    });

    await runPush(harness.deps, pushInput());

    expect(harness.uploaded).toEqual([]);
    expect(harness.progress.some((progress) => progress.phase === "upload")).toBe(false);
  });

  it("送信の途中でabortされると残りを送らずcancelledになる", async () => {
    const controller = new AbortController();
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a"), missingBlob("sha-b")] })],
      signal: controller.signal,
      onUpload: () => controller.abort(),
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.uploaded).toEqual(["sha-a"]);
    expect(harness.calls).not.toContain(`finalizePush:${PUSH_ID}`);
  });
});

describe("runPush: finalize", () => {
  it("202の後は処理が進んでいる間は待ち、確認完了後に同じpushIdで確定する", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [verifying(30), enqueued()],
      status: [
        statusResponse("verifying", {
          verification: {
            cursor: 1000,
            verifiedEntryCount: 1000,
            entryCount: 1200,
            retryAfter: 30,
          },
        }),
        statusResponse("verified"),
        statusResponse("succeeded"),
      ],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.finalizeInputs.map((input) => input.pushId)).toEqual([PUSH_ID, PUSH_ID]);
    expect(harness.sleeps).toEqual([30_000, 30_000]);
    expect(harness.progress).toContainEqual({
      phase: "finalize",
      message: "Verifying files…",
      done: 500,
      total: 1200,
    });
  });

  it("blobs_incompleteならbeginをやり直して不足blobを送り直す", async () => {
    const harness = createHarness({
      begin: [
        beginResponse({ missingBlobs: [missingBlob("sha-a")] }),
        beginResponse({ missingBlobs: [missingBlob("sha-b")] }),
      ],
      finalize: [apiError("blobs_incomplete"), enqueued()],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.calls).toEqual([
      "beginPush",
      `onPushStarted:${PUSH_ID}`,
      `confirmPush:${PUSH_ID}`,
      "loadBlob:sha-a",
      "uploadBlob:sha-a",
      `finalizePush:${PUSH_ID}`,
      "beginPush",
      // やり直したbeginが新しいPush世代を返すことがあるので、pushIdの記録と
      // confirmもやり直す（確認前のuploadは拒否されるため）
      `onPushStarted:${PUSH_ID}`,
      `confirmPush:${PUSH_ID}`,
      "loadBlob:sha-b",
      "uploadBlob:sha-b",
      `finalizePush:${PUSH_ID}`,
      `getPushStatus:${PUSH_ID}`,
    ]);
    expect(harness.startedPushIds).toEqual([PUSH_ID, PUSH_ID]);
  });

  it("やり直しのbeginがlarge_uploadを返したら、その応答で確認を取ってから送り直す", async () => {
    const confirmed: PushBeginResponse[] = [];
    const retried = beginResponse({
      confirmationRequired: true,
      preflight: {
        missingBlobCount: 1,
        missingBlobBytes: 2048,
        confirmationReasons: ["large_upload"],
      },
      missingBlobs: [missingBlob("sha-b", 2048)],
    });
    const harness = createHarness({
      begin: [beginResponse(), retried],
      finalize: [apiError("blobs_incomplete"), enqueued()],
      status: [statusResponse("succeeded")],
      confirm: (begin) => {
        confirmed.push(begin);
        return true;
      },
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(confirmed).toEqual([retried]);
    expect(harness.calls.slice(harness.calls.lastIndexOf("beginPush"))).toEqual([
      "beginPush",
      `onPushStarted:${PUSH_ID}`,
      "confirm",
      `confirmPush:${PUSH_ID}`,
      "loadBlob:sha-b",
      "uploadBlob:sha-b",
      `finalizePush:${PUSH_ID}`,
      `getPushStatus:${PUSH_ID}`,
    ]);
  });

  it("やり直しの確認を断ると、confirmPushもuploadBlobも呼ばずにcancelledになる", async () => {
    const harness = createHarness({
      begin: [
        beginResponse(),
        beginResponse({
          confirmationRequired: true,
          preflight: { confirmationReasons: ["large_upload"] },
          missingBlobs: [missingBlob("sha-b")],
        }),
      ],
      finalize: [apiError("blobs_incomplete")],
      confirm: () => false,
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.calls.slice(harness.calls.lastIndexOf("beginPush"))).toEqual([
      "beginPush",
      `onPushStarted:${PUSH_ID}`,
      "confirm",
    ]);
  });

  it("送信量以外の理由だけなら、やり直しでは確認を出さない", async () => {
    const approved = {
      confirmationRequired: true,
      preflight: { deletedCount: 30, confirmationReasons: ["large_delete" as const] },
    };
    const harness = createHarness({
      begin: [
        beginResponse(approved),
        beginResponse({ ...approved, missingBlobs: [missingBlob("sha-b")] }),
      ],
      finalize: [apiError("blobs_incomplete"), enqueued()],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, { ...pushInput(), requireConfirmation: true });

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.calls.filter((call) => call === "confirm")).toHaveLength(1);
    expect(harness.uploaded).toEqual(["sha-b"]);
  });

  it("送り直してもblobs_incompleteならエラーにする", async () => {
    const harness = createHarness({
      begin: [
        beginResponse({ missingBlobs: [missingBlob("sha-a")] }),
        beginResponse({ missingBlobs: [missingBlob("sha-a")] }),
      ],
      finalize: [apiError("blobs_incomplete"), apiError("blobs_incomplete")],
    });

    const error = await catchApiError(() => runPush(harness.deps, pushInput()));

    expect(error.code).toBe("blobs_incomplete");
    expect(harness.calls.filter((call) => call === "beginPush")).toHaveLength(2);
  });

  it("sync_run_activeならretryAfter秒だけ待って再送する", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [apiError("sync_run_active", 3), enqueued()],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.sleeps).toEqual([3000]);
  });

  it("sync_run_activeが上限まで続いたら、理由を添えて結果未確認にする", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: Array.from({ length: 6 }, () => apiError("sync_run_active")),
    });

    const outcome = await runPush(harness.deps, pushInput());
    expect(outcome).toMatchObject({ status: "unconfirmed", error: { code: "sync_run_active" } });
    // 5回だけ待ち直し、6回目の失敗で諦める。retryAfterが無いときは既定の10秒
    expect(harness.sleeps).toEqual([10_000, 10_000, 10_000, 10_000, 10_000]);
    expect(harness.calls.filter((call) => call === `finalizePush:${PUSH_ID}`)).toHaveLength(6);
  });

  it("finalizeの応答を失い、再送時に既に終端していたらstatusで結果を確認する", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [networkError("offline"), apiError("push_not_found")],
      status: [statusResponse("succeeded")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
    expect(harness.finalizeInputs.map((input) => input.pushId)).toEqual([PUSH_ID, PUSH_ID]);
    expect(harness.sleeps).toEqual([10_000]);
  });

  it("完備確認の待機中にabortされるとcancelledになり、再送しない", async () => {
    const controller = new AbortController();
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [verifying(30), enqueued()],
      signal: controller.signal,
      onSleep: () => controller.abort(),
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.calls.filter((call) => call === `finalizePush:${PUSH_ID}`)).toHaveLength(1);
    expect(harness.calls).not.toContain(`getPushStatus:${PUSH_ID}`);
  });
});

describe("runPush: 適用の待ち", () => {
  it("初回も処理中も一時的な失敗を待ち直し、同じPushの結果を取得する", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [
        networkError("offline"),
        statusResponse("transforming"),
        apiError("rate_limited", 20),
        statusResponse("succeeded"),
      ],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
    expect(harness.sleeps).toEqual([3000, 3000, 20_000]);
    expect(harness.finalizeInputs).toHaveLength(1);
  });

  it("処理中に通信が切れたまま開始から10分経ったら、処理中と断定しない", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [statusResponse("transforming"), networkError("offline"), networkError("offline")],
      advanceMsPerSleep: 5 * 60 * 1000,
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "unconfirmed", error: { status: 0 } });
    expect(harness.sleeps).toHaveLength(2);
  });

  it("認証切れは待たずに理由を返す", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [apiError("unauthorized")],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "unconfirmed", error: { code: "unauthorized" } });
    expect(harness.sleeps).toEqual([]);
  });

  it("終わるまでpollし、間隔を伸ばしながら待つ", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [
        statusResponse("transforming"),
        statusResponse("published"),
        statusResponse("succeeded"),
      ],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
    expect(harness.sleeps).toEqual([3000, 4500]);
  });

  it.each(["failed", "expired"] as const)("statusが%sならfailedを返す", async (state) => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [statusResponse(state)],
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "failed" });
  });

  it("待機中に上限時間を過ぎても最後に状況を確認し、処理中ならapplyingを返す", async () => {
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [statusResponse("transforming"), statusResponse("published")],
      // 1回のsleepでpollの上限（10分）を超える仮想時間を進める
      advanceMsPerSleep: 20 * 60 * 1000,
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applying", result: { state: "published" } });
    expect(harness.sleeps).toEqual([3000]);
  });

  it.each([
    ["処理中", statusResponse("transforming")],
    ["通信失敗", networkError("offline")],
  ] as const)("%sの待機中に停止されたら、問い合わせを続けない", async (_, first) => {
    const controller = new AbortController();
    const harness = createHarness({
      begin: [beginResponse()],
      finalize: [enqueued()],
      status: [first, statusResponse("succeeded")],
      signal: controller.signal,
      onSleep: () => controller.abort(),
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.calls.filter((call) => call === `getPushStatus:${PUSH_ID}`)).toHaveLength(1);
  });
});

describe("runPush: uploadの再試行", () => {
  it("rate_limitedはRetry-Afterだけ待って同じblobを送り直す", async () => {
    let attempts = 0;
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a")] })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
      onUpload: () => {
        attempts += 1;
        if (attempts <= 2) throw apiError("rate_limited", 7);
      },
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(attempts).toBe(3);
    expect(harness.sleeps).toEqual([7000, 7000]);
  });

  it("同じ原本の先行putが処理中（blobs_incomplete）なら、所有権が解けるまで待って送り直す", async () => {
    let attempts = 0;
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a")] })],
      finalize: [enqueued()],
      status: [statusResponse("succeeded")],
      onUpload: () => {
        attempts += 1;
        if (attempts === 1) throw apiError("internal_error");
        if (attempts === 2) throw apiError("blobs_incomplete");
      },
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.sleeps).toEqual([5000, 15_000]);
    // finalizeの`blobs_incomplete`と違い、beginからはやり直さない
    expect(harness.calls.filter((call) => call === "beginPush")).toHaveLength(1);
  });

  it("再試行の待機中にabortされるとcancelledになり、送り直さない", async () => {
    const controller = new AbortController();
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a")] })],
      signal: controller.signal,
      onUpload: () => {
        throw apiError("rate_limited");
      },
      onSleep: () => controller.abort(),
    });

    const outcome = await runPush(harness.deps, pushInput());

    expect(outcome).toEqual({ status: "cancelled" });
    expect(harness.uploaded).toEqual(["sha-a"]);
  });

  it("待っても直らない失敗は待たずに、送信済みの件数を添えて投げる", async () => {
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a"), missingBlob("sha-b")] })],
      onUpload: (sha256) => {
        if (sha256 === "sha-b") throw apiError("hash_mismatch");
      },
    });

    const error = await catchUploadError(() => runPush(harness.deps, pushInput()));

    expect(error).toMatchObject({ uploaded: 1, total: 2, cause: { code: "hash_mismatch" } });
    expect(harness.sleeps).toEqual([]);
  });

  it("再試行の上限を超えたら投げる", async () => {
    let attempts = 0;
    const harness = createHarness({
      begin: [beginResponse({ missingBlobs: [missingBlob("sha-a")] })],
      onUpload: () => {
        attempts += 1;
        throw apiError("rate_limited");
      },
    });

    const error = await catchUploadError(() => runPush(harness.deps, pushInput()));

    expect(error.cause).toMatchObject({ code: "rate_limited" });
    expect(attempts).toBe(6);
  });
});

describe("resumePush", () => {
  it("succeededならappliedを返す", async () => {
    const harness = createHarness({ status: [statusResponse("succeeded")] });

    const outcome = await resumePush(harness.deps, PUSH_ID);

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
  });

  it.each(["failed", "expired"] as const)("%sならfailedを返す", async (state) => {
    const harness = createHarness({ status: [statusResponse(state)] });

    const outcome = await resumePush(harness.deps, PUSH_ID);

    expect(outcome).toMatchObject({ status: "failed" });
  });

  it.each(["preflight", "confirmed"] as const)(
    "%sならnullを返す（走査からやり直して同じPushへ合流する）",
    async (state) => {
      const harness = createHarness({ status: [statusResponse(state)] });

      expect(await resumePush(harness.deps, PUSH_ID)).toBeNull();
    },
  );

  it("前回の完備確認が進む間は待ち、止まったら同じ内容で確定を再開する", async () => {
    const previous = { pushId: "previous", baseRevision: 7, manifestHash: "previous-hash" };
    const progress = (cursor: number) =>
      statusResponse("verifying", {
        ...previous,
        verification: { cursor, verifiedEntryCount: cursor, entryCount: 1200, retryAfter: 30 },
      });
    const harness = createHarness({
      status: [
        progress(500),
        progress(1000),
        progress(1000),
        statusResponse("succeeded", previous),
      ],
      finalize: [enqueued()],
    });

    const outcome = await resumePush(harness.deps, previous.pushId);

    expect(outcome).toMatchObject({ status: "applied" });
    expect(harness.sleeps).toEqual([30_000, 30_000]);
    expect(harness.finalizeInputs).toEqual([previous]);
    expect(harness.manifests).toEqual([]);
  });

  it("push_not_foundならnullを返す", async () => {
    const harness = createHarness({ status: [apiError("push_not_found")] });

    expect(await resumePush(harness.deps, PUSH_ID)).toBeNull();
  });

  it("適用中の段階ならpollして結果を返す", async () => {
    const harness = createHarness({
      status: [statusResponse("transforming"), statusResponse("succeeded")],
    });

    const outcome = await resumePush(harness.deps, PUSH_ID);

    expect(outcome).toMatchObject({ status: "applied", revision: 13 });
    expect(harness.calls).toEqual([`getPushStatus:${PUSH_ID}`, `getPushStatus:${PUSH_ID}`]);
  });
});
