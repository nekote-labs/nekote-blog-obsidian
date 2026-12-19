import { beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";

const state = vi.hoisted(() => ({
  notices: [] as Array<{ initial: string | DocumentFragment; duration: number | undefined }>,
}));

vi.mock("obsidian", () => {
  class Notice {
    constructor(message: string | DocumentFragment, duration?: number) {
      state.notices.push({ initial: message, duration });
    }
  }

  return { Notice };
});

vi.mock("../src/ui/confirm-modal", () => ({ confirmWithModal: vi.fn() }));
vi.mock("../src/ui/report-modal", () => ({ showReportModal: vi.fn() }));

import { createPublishUi, type ProgressStatusBar } from "../src/ui/publish-ui";

function createStatusBar(): ProgressStatusBar & { text: string; visible: boolean } {
  return {
    text: "",
    visible: false,
    setText(value: string | DocumentFragment) {
      this.text = String(value);
    },
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
  };
}

beforeEach(() => {
  state.notices.length = 0;
});

describe("createPublishUi().progress()", () => {
  it("途中経過は通知を出さず、ステータスバーの1行を書き換える", () => {
    const statusBar = createStatusBar();
    const ui = createPublishUi({} as App, statusBar);

    ui.progress("ファイルを送信しています…", "4 / 18");
    ui.progress("ファイルを送信しています…", "5 / 18");

    expect(state.notices).toEqual([]);
    expect(statusBar).toMatchObject({
      text: "Nekote Blog: ファイルを送信しています… 5 / 18",
      visible: true,
    });
  });
});

describe("createPublishUi().notice()", () => {
  it("開始の合図を出しても、ステータスバーの進捗は消さない", () => {
    const statusBar = createStatusBar();
    const ui = createPublishUi({} as App, statusBar);

    ui.progress("ファイルを送信しています…", "0 / 18");
    ui.notice("Nekote Blog: 18件のファイルの送信を開始しました", 3000);

    expect(state.notices.map((notice) => [notice.initial, notice.duration])).toEqual([
      ["Nekote Blog: 18件のファイルの送信を開始しました", 3000],
    ]);
    expect(statusBar.visible).toBe(true);
  });
});

describe("createPublishUi().report()", () => {
  it("完了通知を出し、ステータスバーの進捗を消す", () => {
    const statusBar = createStatusBar();
    const ui = createPublishUi({} as App, statusBar);
    ui.progress("反映しています…");
    ui.report({
      outcome: "applied",
      headline: "反映しました",
      paragraphs: [],
      articles: [],
      samples: [],
    });

    expect(state.notices.map((notice) => notice.initial)).toEqual(["Nekote Blog: 反映しました"]);
    expect(statusBar).toMatchObject({ text: "", visible: false });
  });
});
