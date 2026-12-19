// `PublishUi`のObsidian実装。進捗はステータスバーの1項目を書き換えて出す。
//
// 進捗を通知（Notice）で出すと、右上のボタンに重なって操作を妨げる。消える時間を付けると、
// 送信が長いときに途中から何も見えなくなる。**途中経過はステータスバーにだけ出す**。
// モバイルにはステータスバーが無いので、送信開始や前回の反映を再試行するときの合図と結果だけが見える。
import { Notice, type App } from "obsidian";
import type { ConfirmRequest, PublishReport, PublishUi } from "../sync/publish";
import { confirmWithModal } from "./confirm-modal";
import { showReportModal } from "./report-modal";

export interface DisposablePublishUi extends PublishUi {
  /** 反映が終わったら必ず呼ぶ。残っている進捗を消す */
  dispose: () => void;
}

/** 進捗を出すステータスバーの項目（`Plugin.addStatusBarItem()`の戻り値） */
export type ProgressStatusBar = Pick<HTMLElement, "setText" | "show" | "hide">;

function headline(message: string): string {
  return `Nekote Blog: ${message}`;
}

function noticeMessage(message: string, detail?: string): string | DocumentFragment {
  if (detail === undefined) return headline(message);

  return createFragment((fragment) => {
    fragment.append(headline(message), createEl("br"), detail);
  });
}

export function createPublishUi(app: App, statusBar: ProgressStatusBar): DisposablePublishUi {
  const hideProgress = (): void => {
    statusBar.setText("");
    statusBar.hide();
  };

  return {
    confirm: (request: ConfirmRequest) => {
      // 利用者の返事を待つあいだは、処理中の表示を残さない
      hideProgress();
      return confirmWithModal(app, request);
    },
    progress: (message: string, detail?: string) => {
      statusBar.setText(
        detail === undefined ? headline(message) : `${headline(message)} ${detail}`,
      );
      statusBar.show();
    },
    notice: (message: string, durationMs?: number) => {
      new Notice(message, durationMs);
    },
    report: (report: PublishReport) => {
      hideProgress();
      const quiet =
        report.outcome === "applied" &&
        !report.hasArticleErrors &&
        report.articles.every((article) => article.issues.length === 0) &&
        (report.samples ?? []).length === 0;
      if (quiet) {
        new Notice(noticeMessage(report.headline, report.nextStep), 8000);
        return;
      }
      showReportModal(app, report);
    },
    dispose: hideProgress,
  };
}
