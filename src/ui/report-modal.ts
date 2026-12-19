// 反映の結果。記事別のエラー・警告をここでまとめて見せる。
//
// Noticeは数秒で消えるので、直すべき記事が複数あるときに読み切れない。
// 記事エラーがある結果はモーダルで残す。
import { Modal, type App } from "obsidian";
import { getTranslations } from "../i18n";
import type { PublishReport } from "../sync/publish";
import { appendTruncatedItems } from "./truncated-list";

const MAX_LISTED_ITEMS = 30;

class ReportModal extends Modal {
  private readonly report: PublishReport;

  constructor(app: App, report: PublishReport) {
    super(app);
    this.report = report;
  }

  onOpen(): void {
    const t = getTranslations().reportModal;
    this.setTitle(this.report.headline);
    const { contentEl } = this;

    for (const paragraph of this.report.paragraphs) {
      contentEl.createEl("p", { text: paragraph });
    }
    if (this.report.nextStep !== undefined) {
      contentEl.createEl("p", { text: this.report.nextStep });
    }

    const samples = this.report.samples ?? [];
    const errors = samples.filter((sample) => sample.kind === "error");
    const noteErrors: ReportMessage[] = [];
    const conversions = [];
    for (const article of this.report.articles) {
      const messages = [];
      for (const { level, message } of article.issues) {
        if (level === "warning") {
          messages.push(message);
        } else if (
          !errors.some((error) => error.path === article.path && error.message === message)
        ) {
          noteErrors.push({ path: article.path, message });
        }
      }
      if (messages.length > 0) conversions.push({ article, messages });
    }

    appendMessages(contentEl, t.errors, errors, "nekote-blog-issue-error");
    appendMessages(contentEl, t.noteErrors, noteErrors, "nekote-blog-issue-error");
    appendMessages(
      contentEl,
      t.warnings,
      samples.filter((sample) => sample.kind === "warning"),
    );
    if (conversions.length === 0) return;

    contentEl.createEl("p", { text: t.conversions(conversions.length) });
    const list = contentEl.createEl("ul", { cls: "nekote-blog-conversions" });
    appendTruncatedItems(list, conversions, MAX_LISTED_ITEMS, ({ article, messages }) => {
      const details = list.createEl("li").createEl("details", { cls: "nekote-blog-section" });
      details.createEl("summary", { text: t.article(article.title, messages.length) });
      details.createDiv({ cls: "nekote-blog-description", text: article.path });
      const issues = details.createEl("ul", { cls: "nekote-blog-list" });
      for (const message of messages) issues.createEl("li", { text: message });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

interface ReportMessage {
  path?: string;
  message: string;
}

function appendMessages(
  contentEl: HTMLElement,
  title: string,
  messages: ReportMessage[],
  cls?: string,
): void {
  if (messages.length === 0) return;
  contentEl.createEl("h4", { cls, text: title });
  const list = contentEl.createEl("ul", { cls: "nekote-blog-list" });
  appendTruncatedItems(list, messages, MAX_LISTED_ITEMS, ({ path, message }) => {
    list.createEl("li", { text: path === undefined ? message : `${path} — ${message}` });
  });
}

export function showReportModal(app: App, report: PublishReport): void {
  new ReportModal(app, report).open();
}
