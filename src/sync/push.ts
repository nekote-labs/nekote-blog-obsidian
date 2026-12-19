// Push世代の状態機械（begin → confirm → 不足blobのupload → finalize → status）。
//
// 契約はspec/obsidian.md「Pushライフサイクルの契約」。ここで守るのは次の3つ。
//
// - `confirm`を通るまで原本を1件も送らない
// - `finalize`の202は完備確認の継続中。`retryAfter`のあとに進み具合を確認する
// - 中断後は原本の送信中ならbeginで合流し、完備確認に入っていれば同じpushIdで確定を続ける
//
// `baseRevision`不一致（409）はここでは自動で上書きしない。呼び出し側が利用者へ
// 差分を見せて確認を取り、新しいbaseで作り直す。
import type { NekoteApiClient } from "../api/client";
import { getTranslations } from "../i18n";
import { NekoteApiError } from "../protocol/errors";
import type {
  MissingBlob,
  PushBeginResponse,
  PushStatusResponse,
  PushVerificationProgress,
  SyncManifest,
} from "../protocol/types";

/**
 * begin応答の`mode`が送った`mode`と違う（`mode`を知らない古いサーバーを含む）。
 *
 * **原本を1件も送らず、pushIdも記録せずに中止する**。部分manifestを全量として
 * 適用されると、載せなかった記事がすべて削除される
 */
export class PushModeMismatchError extends Error {
  constructor() {
    super(getTranslations().publish.modeMismatch);
    this.name = "PushModeMismatchError";
  }
}

/**
 * 原本の送信が途中で失敗した。`uploaded`件はサーバーが受理済みで、同じ内容で反映し直すと
 * beginが処理中のPushへ合流し、残りだけを送る
 */
export class PushUploadError extends Error {
  readonly uploaded: number;
  readonly total: number;

  constructor(cause: unknown, uploaded: number, total: number) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "PushUploadError";
    this.uploaded = uploaded;
    this.total = total;
  }
}

/** 適用中のstatus pollの間隔（ミリ秒）。待つほど伸ばす */
const POLL_MIN_INTERVAL_MS = 3_000;
const POLL_MAX_INTERVAL_MS = 15_000;

/** 通信の再試行を含めてstatusを待つ上限 */
const POLL_TIMEOUT_MS = 10 * 60 * 1000;

/** 一時的な失敗でfinalizeを待ち直す回数 */
const FINALIZE_RETRY_LIMIT = 5;
const FINALIZE_RETRY_INTERVAL_MS = 10_000;

/** 1件のuploadを待ち直す回数。初回同期は数百〜数千件を連続で送るのでrate limitに当たる */
const UPLOAD_RETRY_LIMIT = 5;
const UPLOAD_RETRY_INTERVAL_MS = 5_000;
/**
 * 同じ原本の先行putが処理中のときの待ち時間。サーバーは内部の失敗で終わったputの
 * 所有権を60秒持ち続けるので、上限回数のうちにそれを超えるだけ待つ
 */
const UPLOAD_CLAIM_RETRY_INTERVAL_MS = 15_000;

export interface PushProgress {
  phase: "begin" | "upload" | "finalize" | "apply";
  message: string;
  done?: number;
  total?: number;
}

type Incomplete =
  | { status: "cancelled" }
  | { status: "unconfirmed"; error: NekoteApiError }
  | { status: "applying"; result?: PushStatusResponse };

export type PushOutcome =
  | { status: "applied"; revision: number; result: PushStatusResponse }
  | { status: "failed"; result: PushStatusResponse }
  | Incomplete;

export interface PushDeps {
  client: NekoteApiClient;
  /** sha256から原本を作り直す（`ScanResult.loadBlob`） */
  loadBlob: (sha256: string) => Promise<ArrayBuffer>;
  /** 追加確認。`false`なら原本を送らずに終わる */
  confirm: (begin: PushBeginResponse) => Promise<boolean>;
  report: (progress: PushProgress) => void;
  sleep: (milliseconds: number) => Promise<void>;
  /** Push世代が始まった時点で1回呼ぶ。中断後の再開と結果報告に使う */
  onPushStarted: (begin: PushBeginResponse) => void;
  signal: AbortSignal;
}

export interface PushInput {
  manifest: SyncManifest;
  manifestHash: string;
  /**
   * サーバーが追加確認を求めなくても、原本を送る前に必ず1回確認する。
   * 送信前のローカル確認を省いた経路（初回接続・別ソースからの切替）が立てる
   */
  requireConfirmation?: boolean;
}

export async function runPush(deps: PushDeps, input: PushInput): Promise<PushOutcome> {
  deps.report({ phase: "begin", message: getTranslations().push.begin });
  let begin = await deps.client.beginPush(input.manifest);
  assertSameMode(begin, input);
  deps.onPushStarted(begin);
  if (deps.signal.aborted) return { status: "cancelled" };

  if (
    (begin.confirmationRequired || input.requireConfirmation === true) &&
    !(await deps.confirm(begin))
  ) {
    return { status: "cancelled" };
  }
  if (!(await stageBlobs(deps, begin))) return { status: "cancelled" };

  // 完備確認が欠落を見つけたら、beginで不足を取り直して送り直す。取り直しても
  // 埋まらない場合はそこで諦める（同じ往復を繰り返さない）
  try {
    return await finalizeAndWait(deps, begin, input.manifestHash);
  } catch (error) {
    if (!(error instanceof NekoteApiError) || error.code !== "blobs_incomplete") throw error;
    // 同じmanifestのbeginは処理中のPushへ合流するが、期限切れなら**新しいPush世代**に
    // なる。pushIdの記録と`confirm`もやり直さないと、確認前のuploadとして拒否される
    begin = await deps.client.beginPush(input.manifest);
    assertSameMode(begin, input);
    deps.onPushStarted(begin);
    if (deps.signal.aborted) return { status: "cancelled" };
    // 不足分を数え直した送信量は、最初の確認では見せていない。削除や変更件数など
    // ほかの理由は承認済みなので、`confirmationRequired`では判定しない
    if (
      begin.preflight.confirmationReasons.includes("large_upload") &&
      !(await deps.confirm(begin))
    ) {
      return { status: "cancelled" };
    }
    if (!(await stageBlobs(deps, begin))) return { status: "cancelled" };
    return finalizeAndWait(deps, begin, input.manifestHash);
  }
}

/**
 * 送った`mode`とサーバーが解釈した`mode`を突き合わせる。
 *
 * **`confirm`とpushIdの記録より前**に呼ぶ。pushIdを記録すると、次回起動時に
 * `resumePush()`がこのPushを追ってしまう
 */
function assertSameMode(begin: PushBeginResponse, input: PushInput): void {
  if (begin.mode !== input.manifest.mode) throw new PushModeMismatchError();
}

/**
 * `confirm`を通してから不足blobを送る。
 *
 * **confirm前のuploadは`not_confirmed`で拒否される**ので、この順序は入れ替えられない。
 * 確定済みPushへの`confirm`は冪等成功なので、再開時にそのまま呼び直してよい
 */
async function stageBlobs(deps: PushDeps, begin: PushBeginResponse): Promise<boolean> {
  await deps.client.confirmPush({ pushId: begin.pushId, manifestHash: begin.manifestHash });
  return uploadBlobs(deps, begin.pushId, begin.missingBlobs);
}

async function uploadBlobs(
  deps: PushDeps,
  pushId: string,
  missing: readonly MissingBlob[],
): Promise<boolean> {
  for (const [index, blob] of missing.entries()) {
    if (deps.signal.aborted) return false;
    deps.report({
      phase: "upload",
      message: getTranslations().push.upload,
      done: index,
      total: missing.length,
    });
    try {
      await uploadOne(deps, pushId, blob);
    } catch (error) {
      // プラグインの停止と重なった失敗は中断として扱う（停止中に結果画面を開かない）
      if (deps.signal.aborted) return false;
      throw new PushUploadError(error, index, missing.length);
    }
  }
  if (missing.length > 0) {
    deps.report({
      phase: "upload",
      message: getTranslations().push.upload,
      done: missing.length,
      total: missing.length,
    });
  }
  return true;
}

/**
 * 原本1件を送る。**待てば通る失敗だけ**を再試行する。
 *
 * 初回同期は数百〜数千件を連続で送るのでrate limitに当たりやすく、1件の429で
 * Push全体を落とすと最初からやり直しになる（送信済みのblobは再利用されるが、
 * 利用者から見れば失敗にしか見えない）
 */
async function uploadOne(deps: PushDeps, pushId: string, blob: MissingBlob): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // 1件ずつ読んで送り、次へ行く前に捨てる（大きなvaultでも同時に持つのは1件だけ）
      const bytes = await deps.loadBlob(blob.sha256);
      await deps.client.uploadBlob({ pushId, sha256: blob.sha256, bytes });
      return;
    } catch (error) {
      const waitMs = uploadRetryWaitMs(error);
      if (waitMs === null || attempt >= UPLOAD_RETRY_LIMIT || deps.signal.aborted) throw error;
      // 待機中に止められたら送り直さない（投げた先の`uploadBlobs`が中断として終える）
      if (!(await sleepUnlessAborted(deps, waitMs))) throw error;
    }
  }
}

/** 待てば通る失敗なら待ち時間を返す。`null`は待っても直らない失敗 */
function uploadRetryWaitMs(error: unknown): number | null {
  if (!(error instanceof NekoteApiError)) return null;
  // blob putの`blobs_incomplete`は、同じ原本の先行putが処理中（サーバー内部の失敗で500を
  // 返したputの所有権が残っている）のときと、保存先の世代が失効したときの両方で返り、
  // 端末からは見分けられない。待てば通る前者から復旧するため、回数を限って再試行する
  const isBlobsIncomplete = error.code === "blobs_incomplete";
  if (!isBlobsIncomplete && !error.isRetryable) return null;
  if (error.retryAfterSeconds !== undefined) return error.retryAfterSeconds * 1000;
  return isBlobsIncomplete ? UPLOAD_CLAIM_RETRY_INTERVAL_MS : UPLOAD_RETRY_INTERVAL_MS;
}

/** 同じPushの確定を繰り返しても、サーバーは重複して適用しない */
async function finalizeAndWait(
  deps: PushDeps,
  { pushId, baseRevision }: Pick<PushBeginResponse, "pushId" | "baseRevision">,
  manifestHash: string,
  deadline = Date.now() + POLL_TIMEOUT_MS,
): Promise<PushOutcome> {
  let retries = 0;
  for (;;) {
    if (deps.signal.aborted) return { status: "cancelled" };
    deps.report({ phase: "finalize", message: getTranslations().push.finalize });

    let response;
    try {
      response = await deps.client.finalizePush({ pushId, manifestHash, baseRevision });
    } catch (error) {
      if (deps.signal.aborted) return { status: "cancelled" };
      if (!(error instanceof NekoteApiError)) throw error;
      // 応答を受け取れない間に完了したPushは、finalizeが404でもstatusは読める
      if (error.code === "push_not_found") return pollUntilApplied(deps, pushId);
      if (error.code === "blobs_incomplete" || error.code === "revision_conflict") throw error;
      const waitMs = (error.retryAfterSeconds ?? 0) * 1000 || FINALIZE_RETRY_INTERVAL_MS;
      if (!error.isRetryable || retries >= FINALIZE_RETRY_LIMIT || Date.now() + waitMs > deadline) {
        return { status: "unconfirmed", error };
      }
      retries += 1;
      deps.report({ phase: "finalize", message: getTranslations().push.retrying });
      if (!(await sleepUnlessAborted(deps, waitMs))) return { status: "cancelled" };
      if (Date.now() > deadline) return { status: "unconfirmed", error };
      continue;
    }

    if (response.state === "enqueued") return pollUntilApplied(deps, pushId);

    const result = await waitForVerification(deps, pushId, response.verification, deadline);
    if (!("state" in result)) return result;
    // 欠落を見つけてconfirmedに戻った場合も、finalizeで不足の詳細を取り直す
    if (
      result.state !== "verifying" &&
      result.state !== "verified" &&
      result.state !== "confirmed"
    ) {
      return pollUntilApplied(deps, pushId, deadline, result);
    }
  }
}

/** サーバー側で確認が進んでいる間は任せる。止まったら呼び出し元で同じfinalizeを再送する */
async function waitForVerification(
  deps: PushDeps,
  pushId: string,
  progress: PushVerificationProgress,
  deadline: number,
): Promise<PushStatusResponse | Incomplete> {
  for (;;) {
    if (deps.signal.aborted) return { status: "cancelled" };
    const waitMs = progress.retryAfter * 1000;
    if (Date.now() + waitMs > deadline) return { status: "applying" };
    deps.report({
      phase: "finalize",
      message: getTranslations().push.finalize,
      done: progress.verifiedEntryCount,
      total: progress.entryCount,
    });
    if (!(await sleepUnlessAborted(deps, waitMs))) return { status: "cancelled" };
    if (Date.now() > deadline) return { status: "applying" };
    const result = await readStatus(deps, pushId, deadline);
    if (!("state" in result) || result.state !== "verifying" || !result.verification) return result;
    if (result.verification.cursor === progress.cursor) return result;
    progress = result.verification;
  }
}

function nextInterval(interval: number): number {
  return Math.min(POLL_MAX_INTERVAL_MS, Math.round(interval * 1.5));
}

/** 初回の問い合わせも再開時も、通信が戻るまで同じ期限内で待つ */
async function readStatus(
  deps: PushDeps,
  pushId: string,
  deadline: number,
): Promise<PushStatusResponse | Incomplete> {
  let interval = POLL_MIN_INTERVAL_MS;
  while (!deps.signal.aborted) {
    try {
      const result = await deps.client.getPushStatus(pushId);
      return deps.signal.aborted ? { status: "cancelled" } : result;
    } catch (error) {
      if (deps.signal.aborted) return { status: "cancelled" };
      if (!(error instanceof NekoteApiError)) throw error;
      const remaining = deadline - Date.now();
      const retryAfter = (error.retryAfterSeconds ?? 0) * 1000;
      if (!error.isRetryable || remaining <= 0 || retryAfter > remaining) {
        return { status: "unconfirmed", error };
      }
      deps.report({ phase: "apply", message: getTranslations().push.retrying });
      const waitMs = retryAfter || Math.min(interval, remaining);
      if (!(await sleepUnlessAborted(deps, waitMs))) return { status: "cancelled" };
      if (Date.now() > deadline) return { status: "unconfirmed", error };
      interval = nextInterval(interval);
    }
  }
  return { status: "cancelled" };
}

/** サーバーが処理中と応答したまま時間切れになったときだけapplyingを返す */
async function pollUntilApplied(
  deps: PushDeps,
  pushId: string,
  deadline = Date.now() + POLL_TIMEOUT_MS,
  initial?: PushStatusResponse,
): Promise<PushOutcome> {
  let interval = POLL_MIN_INTERVAL_MS;
  let result = initial ?? (await readStatus(deps, pushId, deadline));

  for (;;) {
    if (!("state" in result)) return result;
    if (result.state === "succeeded") {
      // 通信が戻るまでに他端末が反映すると、appliedRevisionはこのPushより先に進んでいる
      const revision = result.targetRevision ?? result.appliedRevision;
      return { status: "applied", revision, result };
    }
    if (result.state === "failed" || result.state === "expired") {
      return { status: "failed", result };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { status: "applying", result };

    deps.report({ phase: "apply", message: getTranslations().push.apply });
    if (!(await sleepUnlessAborted(deps, Math.min(interval, remaining)))) {
      return { status: "cancelled" };
    }
    if (Date.now() > deadline) return { status: "applying", result };
    interval = nextInterval(interval);
    result = await readStatus(deps, pushId, deadline);
  }
}

/** 待ったあとに中断されていれば`false` */
async function sleepUnlessAborted(deps: PushDeps, milliseconds: number): Promise<boolean> {
  await deps.sleep(milliseconds);
  return !deps.signal.aborted;
}

/** 走査からやり直せる場合だけnullを返す */
export async function resumePush(deps: PushDeps, pushId: string): Promise<PushOutcome | null> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let result = await readStatus(deps, pushId, deadline);
  if ("state" in result && result.state === "verifying" && result.verification) {
    result = await waitForVerification(deps, pushId, result.verification, deadline);
  }
  if (!("state" in result)) {
    if (result.status === "unconfirmed" && result.error.code === "push_not_found") return null;
    return result;
  }

  switch (result.state) {
    case "preflight":
    case "confirmed":
      return null;
    case "verifying":
    case "verified":
      // 完備確認に入るとbeginは合流できない。前回の内容のまま確定を続ける
      try {
        return await finalizeAndWait(
          deps,
          { pushId, baseRevision: result.baseRevision },
          result.manifestHash,
          deadline,
        );
      } catch (error) {
        // 欠落を見つけたPushはconfirmedに戻る。走査からやり直して不足を補う
        if (error instanceof NekoteApiError && error.code === "blobs_incomplete") return null;
        throw error;
      }
    default:
      return pollUntilApplied(deps, pushId, deadline, result);
  }
}
