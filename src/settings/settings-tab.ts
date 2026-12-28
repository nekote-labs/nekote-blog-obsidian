// 設定画面。接続・接続状態の確認・接続解除と、記事（コンテンツルート・Front Matter）・公開の設定を扱う。
//
// Obsidian 1.13の宣言的設定API（`getSettingDefinitions()`）で組む。状態ごとの出し分けは
// 定義の`visible`で表し、見出し・説明文が変わる操作のあとは`update()`で定義を作り直す。
import {
  Notice,
  PluginSettingTab,
  type App,
  type SettingDefinition,
  type SettingDefinitionGroup,
  type SettingDefinitionItem,
} from "obsidian";
import { API_BASE_URLS, isApiEnvironment } from "../api/endpoints";
import type { DeviceAuthorizationPrompt } from "../auth/device-authorization";
import { getTranslations } from "../i18n";
import { NekoteApiError } from "../protocol/errors";
import type { ConnectionResponse } from "../protocol/types";
import { describeContentRoot, quoteContentRoot } from "../sync/publish";
import type NekoteBlogPlugin from "../main";

/** コンテンツルートのdropdownで「未選択」「vaultのルート」を表す値 */
const CONTENT_ROOT_NONE = "__none__";
const CONTENT_ROOT_VAULT = "__vault__";
/** 画像の取り込み先dropdownで「既定（コンテンツルート直下のassets）」を表す値 */
const IMPORT_FOLDER_DEFAULT = "__default__";

/**
 * controlの`key`。値は`getControlValue()`/`setControlValue()`だけを通って出入りする。
 * `deviceName`以外は`PluginSettings`のキーと同名にしてある
 */
const KEY_DEVICE_NAME = "deviceName";
const KEY_CONTENT_ROOT = "contentRoot";
const KEY_IMAGE_IMPORT_FOLDER = "imageImportFolder";
const KEY_AUTO_INSERT_FRONTMATTER = "autoInsertFrontmatter";
const KEY_API_ENVIRONMENT = "apiEnvironment";

export class NekoteBlogSettingTab extends PluginSettingTab {
  private readonly plugin: NekoteBlogPlugin;
  /** 認可の進行中だけ立つ。UIの再描画で作り直す */
  private authorizationController: AbortController | null = null;
  private prompt: DeviceAuthorizationPrompt | null = null;
  private deviceName: string;

  constructor(app: App, plugin: NekoteBlogPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.deviceName = plugin.defaultDeviceName();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // グループの並びは常に固定し、出し分けは`visible`で行う（再描画でDOMを使い回せる）。
    // 状態で先頭の行が入れ替わるセクションは、項目単位の`visible`ではなくグループごと分ける。
    // 隠れた項目もDOMに残るため、Obsidianの`.setting-item:first-child`（区切り線を消す指定）が
    // 隠れた行に当たってしまい、見えている先頭行の上に線が出る。
    // Obsidianはグループを見出しで見分けるので、見出しが同じグループには`id`を付ける
    // （`id`はObsidian 1.14.0から。1.13系では無視され、重複のエラーがコンソールに出るだけ）
    return [
      this.authorizationStartingGroup(),
      this.authorizationWaitingGroup(),
      this.disconnectedGroup(),
      this.connectedGroup(),
      this.contentGroup(),
      this.publishingGroup(),
      this.advancedGroup(),
    ];
  }

  /**
   * controlの現在値を返す。基底実装は`plugin.settings`を直接読むが、
   * dropdownの番兵値へ変換する必要があるものと、設定に持たない`deviceName`があるためoverrideする
   */
  getControlValue(key: string): unknown {
    switch (key) {
      case KEY_DEVICE_NAME:
        // 端末名は保存しない。承認画面へ渡すだけの、設定画面を開いている間の一時値
        return this.deviceName;
      case KEY_CONTENT_ROOT:
        return toDropdownValue(this.plugin.settings.contentRoot);
      case KEY_IMAGE_IMPORT_FOLDER:
        return this.plugin.settings.imageImportFolder ?? IMPORT_FOLDER_DEFAULT;
      case KEY_AUTO_INSERT_FRONTMATTER:
        return this.plugin.settings.autoInsertFrontmatter;
      case KEY_API_ENVIRONMENT:
        return this.plugin.settings.apiEnvironment;
      default:
        return super.getControlValue(key);
    }
  }

  /**
   * controlの変更を保存する。基底実装は`plugin.settings`を直接書き換えて`saveData()`するため、
   * 保存を`updateSettings()`へ集約しているこのプラグインでは使えない
   */
  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key) {
      case KEY_DEVICE_NAME:
        this.deviceName = String(value);
        return;
      case KEY_CONTENT_ROOT:
        await this.plugin.updateSettings({ contentRoot: fromDropdownValue(String(value)) });
        // 「(not found)」の選択肢と公開ボタンの活性が変わるので定義から作り直す
        this.update();
        return;
      case KEY_IMAGE_IMPORT_FOLDER: {
        const folder = String(value);
        await this.plugin.updateSettings({
          imageImportFolder: folder === IMPORT_FOLDER_DEFAULT ? null : folder,
        });
        return;
      }
      case KEY_AUTO_INSERT_FRONTMATTER:
        await this.plugin.updateSettings({ autoInsertFrontmatter: value === true });
        return;
      case KEY_API_ENVIRONMENT:
        if (!isApiEnvironment(value)) return;
        await this.plugin.updateSettings({ apiEnvironment: value });
        // 説明文に出している接続先URLを差し替えるため作り直す
        this.update();
        return;
      default:
        await super.setControlValue(key, value);
    }
  }

  hide(): void {
    // 設定画面を閉じたらpollを止める（開き直せばやり直せる）
    this.cancelAuthorization();
  }

  // --- 承認待ち -------------------------------------------------------------

  /**
   * 認可の開始直後（user code待ち）に出すグループ。
   * この間は接続以外のセクションを出さない
   */
  private authorizationStartingGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    return {
      type: "group",
      id: "authorization-starting",
      heading: t.settings.authorization.heading,
      visible: () => this.authorizationController !== null && this.prompt === null,
      items: [descriptionItem(t.settings.authorization.starting), this.cancelAuthorizationItem()],
    };
  }

  /** 承認待ちに出すグループ。user codeと承認ページへの導線を並べる */
  private authorizationWaitingGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    return {
      type: "group",
      id: "authorization-waiting",
      heading: t.settings.authorization.heading,
      visible: () => this.prompt !== null,
      items: [
        descriptionItem(t.settings.authorization.checkCode),
        {
          name: "",
          render: (setting) => {
            // 再描画で二重に生えないよう、行の中身ごと作り直す
            setting.infoEl.empty();
            setting.infoEl.createDiv({
              cls: "nekote-blog-user-code",
              text: this.prompt?.userCode ?? "",
            });
          },
        },
        {
          name: t.settings.authorization.approvalPage,
          desc: this.prompt?.verificationUri ?? "",
          render: (setting) => {
            setting.addButton((button) =>
              button.setButtonText(t.settings.authorization.openAgain).onClick(() => {
                const prompt = this.prompt;
                if (prompt !== null) this.plugin.openExternal(prompt.verificationUriComplete);
              }),
            );
          },
        },
        this.cancelAuthorizationItem(),
      ],
    };
  }

  /** 認可を中止する行。開始直後と承認待ちの両方の末尾に置く */
  private cancelAuthorizationItem(): SettingDefinition {
    const t = getTranslations();
    return {
      name: "",
      render: (setting) => {
        setting.addButton((button) =>
          button.setButtonText(t.settings.authorization.cancel).onClick(() => {
            this.cancelAuthorization();
            this.update();
          }),
        );
      },
    };
  }

  // --- 接続 -----------------------------------------------------------------

  /** 未接続のときに出すグループ。端末名を入れて接続を始める */
  private disconnectedGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    return {
      type: "group",
      id: "disconnected",
      heading: t.settings.connection.heading,
      visible: () => !this.isAuthorizing() && !this.plugin.connection.isConnected(),
      items: [
        descriptionItem(t.settings.connection.intro),
        {
          name: t.settings.connection.deviceName,
          desc: t.settings.connection.deviceNameDesc,
          control: { type: "text", key: KEY_DEVICE_NAME, placeholder: "Obsidian" },
        },
        {
          name: t.settings.connection.connect,
          desc: t.settings.connection.connectDesc,
          render: (setting) => {
            setting.addButton((button) =>
              button
                .setButtonText(t.settings.connection.connectButton)
                .setCta()
                .onClick(() => {
                  void this.startAuthorization();
                }),
            );
          },
        },
      ],
    };
  }

  /** 接続中に出すグループ。接続先の確認・接続状態の確認・接続解除を並べる */
  private connectedGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    const hint = this.plugin.settings.connection;
    return {
      type: "group",
      id: "connected",
      heading: t.settings.connection.heading,
      visible: () => !this.isAuthorizing() && this.plugin.connection.isConnected(),
      items: [
        {
          name: t.settings.connection.connectedBlog,
          desc:
            hint === null
              ? t.settings.connection.connectedBlogUnknown
              : t.settings.connection.blog(hint.blog.title, hint.blog.subdomain),
        },
        {
          name: t.settings.connection.thisDevice,
          desc: hint === null ? t.settings.connection.thisDeviceUnknown : hint.device.name,
        },
        {
          name: t.settings.connection.checkStatus,
          desc: t.settings.connection.checkStatusDesc,
          render: (setting) => {
            setting.addButton((button) =>
              button.setButtonText(t.settings.connection.checkStatusButton).onClick(() => {
                void this.checkConnection();
              }),
            );
          },
        },
        {
          name: t.settings.connection.disconnect,
          desc: t.settings.connection.disconnectDesc,
          render: (setting) => {
            setting.addButton((button) =>
              button
                .setButtonText(t.settings.connection.disconnectButton)
                .setDestructive()
                .onClick(() => {
                  void this.disconnect();
                }),
            );
          },
        },
      ],
    };
  }

  // --- 記事 -----------------------------------------------------------------

  private contentGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    return {
      type: "group",
      heading: t.settings.content.heading,
      visible: () => !this.isAuthorizing(),
      items: [
        {
          name: t.settings.content.contentRoot,
          desc: t.settings.content.contentRootDesc,
          control: {
            type: "dropdown",
            key: KEY_CONTENT_ROOT,
            options: this.contentRootOptions(),
          },
        },
        {
          name: t.settings.content.imageImportFolder,
          desc: t.settings.content.imageImportFolderDesc,
          control: {
            type: "dropdown",
            key: KEY_IMAGE_IMPORT_FOLDER,
            options: this.imageImportFolderOptions(),
          },
        },
        {
          name: t.settings.content.autoInsertFrontmatter,
          desc: t.settings.content.autoInsertFrontmatterDesc,
          control: { type: "toggle", key: KEY_AUTO_INSERT_FRONTMATTER },
        },
      ],
    };
  }

  /** コンテンツルートの選択肢 */
  private contentRootOptions(): Record<string, string> {
    const t = getTranslations();
    const options: Record<string, string> = {
      [CONTENT_ROOT_NONE]: t.settings.content.contentRootNotSelected,
      [CONTENT_ROOT_VAULT]: describeContentRoot(""),
    };
    const folders = this.plugin.folderPaths().filter((path) => path !== "");
    // 選択済みのフォルダが消えた・名前が変わった場合も、いま何が設定されているかは見せる
    const current = this.plugin.settings.contentRoot;
    if (current !== null && current !== "" && !folders.includes(current)) {
      options[current] = t.settings.content.folderNotFound(current);
    }
    for (const path of folders) options[path] = path;
    return options;
  }

  /** 画像の取り込み先の選択肢 */
  private imageImportFolderOptions(): Record<string, string> {
    const t = getTranslations();
    const options: Record<string, string> = {
      [IMPORT_FOLDER_DEFAULT]: t.settings.content.imageImportFolderDefault,
    };
    const folders = this.plugin.folderPaths().filter((path) => path !== "");
    // 選択済みのフォルダが消えた・名前が変わった場合も、いま何が設定されているかは見せる
    const current = this.plugin.settings.imageImportFolder;
    if (current !== null && !folders.includes(current)) {
      options[current] = t.settings.content.folderNotFound(current);
    }
    for (const path of folders) options[path] = path;
    return options;
  }

  // --- 公開 -----------------------------------------------------------------

  private publishingGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    const lastPush = this.plugin.settings.lastPush;
    return {
      type: "group",
      heading: t.settings.publishing.heading,
      visible: () => !this.isAuthorizing(),
      items: [
        {
          name: t.settings.publishing.lastPublish,
          desc:
            lastPush === null
              ? t.settings.publishing.lastPublishNever
              : t.settings.publishing.lastPublishAt(
                  formatDateTime(lastPush.syncedAt),
                  lastPush.revision,
                ),
        },
        {
          name: t.settings.publishing.publish,
          desc: t.settings.publishing.publishDesc,
          render: (setting) => {
            setting.addButton((button) =>
              button
                .setButtonText(t.settings.publishing.publishButton)
                .setCta()
                .setDisabled(
                  !this.plugin.connection.isConnected() ||
                    this.plugin.settings.contentRoot === null,
                )
                .onClick(() => {
                  void this.plugin.publish({ kind: "all" });
                }),
            );
          },
        },
      ],
    };
  }

  // --- 詳細設定 -------------------------------------------------------------

  private advancedGroup(): SettingDefinitionGroup {
    const t = getTranslations();
    return {
      type: "group",
      heading: t.settings.advanced.heading,
      // 開発者専用（`data.json`へ`"devMode": true`を手書きした端末だけ）。
      // 配布ユーザーにstagingの選択肢を見せない。詳細セクションは今これしか無いので丸ごと隠す
      visible: () => this.plugin.settings.devMode && !this.isAuthorizing(),
      items: [
        {
          name: t.settings.advanced.server,
          desc: this.plugin.connection.isConnected()
            ? t.settings.advanced.serverLocked
            : API_BASE_URLS[this.plugin.settings.apiEnvironment],
          control: {
            type: "dropdown",
            key: KEY_API_ENVIRONMENT,
            options: {
              production: t.settings.advanced.production,
              staging: t.settings.advanced.staging,
            },
            disabled: () => this.plugin.connection.isConnected(),
          },
        },
      ],
    };
  }

  // --- 操作 -----------------------------------------------------------------

  /** 認可の進行中（開始直後・承認待ちのどちらか） */
  private isAuthorizing(): boolean {
    return this.authorizationController !== null || this.prompt !== null;
  }

  private async startAuthorization(): Promise<void> {
    // 進行中なら重ねて開始しない（連打で古いpollが残るのを防ぐ）
    if (this.authorizationController !== null) return;

    const deviceName = this.deviceName.trim() || this.plugin.defaultDeviceName();
    const controller = new AbortController();
    this.authorizationController = controller;
    this.update(); // 接続ボタンを消して開始中表示にする

    try {
      const result = await this.plugin.connection.connect({
        deviceName,
        signal: controller.signal,
        onPrompt: (prompt) => {
          this.prompt = prompt;
          this.plugin.openExternal(prompt.verificationUriComplete);
          this.update();
        },
      });

      const t = getTranslations();
      switch (result.status) {
        case "approved":
          new Notice(t.settings.notices.connected(result.blog.title));
          break;
        case "denied":
          new Notice(t.settings.notices.denied);
          break;
        case "expired":
          new Notice(t.settings.notices.expired);
          break;
        case "cancelled":
          break;
      }
    } catch (error) {
      notifyError(error);
    } finally {
      if (this.authorizationController === controller) {
        this.authorizationController = null;
      }
      this.prompt = null;
      this.update();
    }
  }

  private cancelAuthorization(): void {
    this.authorizationController?.abort();
    this.authorizationController = null;
    this.prompt = null;
  }

  /**
   * サーバーへ問い合わせて接続状態をNoticeで出す。結果は画面に持たない
   * （開き直しや再起動のたびに古くなり、「未確認」という状態を抱えることになるため）
   */
  private async checkConnection(): Promise<void> {
    try {
      const connection = await this.plugin.connection.fetchConnection();
      new Notice(describeConnection(connection), 10000);
      // ブログ名・端末名のhintが更新されるので表示へ反映する
      this.update();
    } catch (error) {
      if (error instanceof NekoteApiError && error.isUnauthorized) {
        new Notice(getTranslations().settings.status.unauthorized, 10000);
        return;
      }
      notifyError(error);
    }
  }

  private async disconnect(): Promise<void> {
    const result = await this.plugin.connection.disconnect();
    const t = getTranslations();
    if (result.revokedOnServer) {
      new Notice(t.settings.notices.disconnected);
    } else {
      new Notice(
        t.settings.notices.disconnectedButNotRevoked(
          result.reason ?? t.settings.notices.unknownReason,
        ),
        10000,
      );
    }
    this.update();
  }
}

/** 見出しの直下へ置く説明文。設定行ではなく段落として出す */
function descriptionItem(text: string): SettingDefinition {
  return {
    name: "",
    render: (setting) => {
      // 再描画で二重に生えないよう、行の中身ごと作り直す
      setting.infoEl.empty();
      setting.infoEl.createEl("p", { cls: "nekote-blog-description", text });
    },
  };
}

function toDropdownValue(contentRoot: string | null): string {
  if (contentRoot === null) return CONTENT_ROOT_NONE;
  return contentRoot === "" ? CONTENT_ROOT_VAULT : contentRoot;
}

function fromDropdownValue(value: string): string | null {
  if (value === CONTENT_ROOT_NONE) return null;
  return value === CONTENT_ROOT_VAULT ? "" : value;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** 「接続状態を確認」の結果Notice */
function describeConnection(connection: ConnectionResponse): string {
  const t = getTranslations().settings.status;
  switch (connection.source.kind) {
    case "none":
      return t.noSource;
    case "other":
      return t.otherSource(connection.source.type);
    case "obsidian":
      return t.obsidianSource(
        connection.source.appliedRevision,
        quoteContentRoot(connection.source.contentRoot),
      );
  }
}

function notifyError(error: unknown): void {
  const message =
    error instanceof NekoteApiError
      ? error.message
      : getTranslations().settings.notices.unexpectedError;
  new Notice(`Nekote Blog: ${message}`, 10000);
}
