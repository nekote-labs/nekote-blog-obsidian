// 日本語の文言。形は`en.ts`（正本）に合わせる。抜け・余り・引数の不一致はtypecheckで落ちる。
import type { LocaleStrings } from "./en";

const publishAll = "Nekote Blogへ全体を反映";
const needsFullPublish = `Nekote Blog: 「このノートだけ反映」を使うには、先に「${publishAll}」を実行してください。`;

export const ja = {
  commands: {
    openDashboard: "ダッシュボードを開く",
    openSettings: "設定を開く",
    publish: "全体を反映",
    publishNote: "このノートだけ反映",
    insertFrontmatter: "Front Matterを挿入",
    pickThumbnail: "サムネイル画像を選択",
    pickCover: "カバー画像を選択",
    publishToNekoteBlog: publishAll,
    fileMenuPublishNote: "Nekote Blog: このノートだけ反映",
    fileMenuPickThumbnail: "Nekote Blog: サムネイル画像を選択",
    fileMenuPickCover: "Nekote Blog: カバー画像を選択",
  },

  publishMenu: {
    notConnected: "ブログに接続していません",
    contentRootNotSelected: "コンテンツルートが未設定です",
    fileMenuNotConnected: "Nekote Blog: ブログに接続していません",
  },

  notices: {
    alreadyPublishing: "Nekote Blog: すでに反映を実行しています。",
    connectFirst: "Nekote Blog: 先にObsidianの設定画面からブログに接続してください。",
    frontmatterInserted: "Nekote Blog: Front Matterを挿入しました。",
    frontmatterAlreadyPresent: "Nekote Blog: Front Matterは挿入済みです。",
    frontmatterInsertFailed: "Nekote Blog: Front Matterを挿入できませんでした。",
    openSettingsManually:
      "Nekote Blog: 設定 → コミュニティプラグイン → Nekote Blogから設定を開いてください。",
  },

  settings: {
    authorization: {
      heading: "承認を待っています",
      starting: "接続を開始しています…",
      checkCode:
        "ブラウザで開いたページに次のコードが表示されていることを確認して、承認してください。",
      approvalPage: "承認ページ",
      openAgain: "もう一度開く",
      cancel: "キャンセル",
    },
    connection: {
      heading: "接続",
      intro:
        "Nekote Blogのアカウントとブログが必要です。「接続」を押すと、ブラウザで承認画面が開きます。",
      deviceName: "端末名",
      deviceNameDesc: "承認画面とダッシュボードの端末一覧に表示されます。",
      connect: "Nekote Blogと接続",
      connectDesc: "この端末だけの接続です。別の端末では改めて接続します。",
      connectButton: "接続",
      connectedBlog: "接続先のブログ",
      connectedBlogUnknown: "接続情報を取得できていません。",
      blog: (title: string, subdomain: string) => `${title}（${subdomain}.nekote.blog）`,
      thisDevice: "この端末",
      thisDeviceUnknown: "不明",
      checkStatus: "接続状態を確認",
      checkStatusDesc: "この端末の接続が有効かどうかと、ブログで使用中の記事ソースを確認します。",
      checkStatusButton: "確認",
      disconnect: "接続を解除",
      disconnectDesc:
        "この端末からは反映できなくなります。公開中の記事はそのまま残ります。再び反映するには接続し直します。",
      disconnectButton: "解除",
    },
    status: {
      noSource:
        "Nekote Blog: この端末の接続は有効です。記事ソースは未設定です。初回の反映時にObsidianが設定されます。",
      otherSource: (type: string) => {
        const source = type === "github" ? "GitHub" : type === "notion" ? "Notion" : type;
        return `Nekote Blog: この端末の接続は有効です。現在の記事ソースは${source}です。初回の反映時にObsidianに切り替わります。`;
      },
      obsidianSource: (revision: number, contentRoot: string) =>
        `Nekote Blog: この端末の接続は有効です。記事ソースはObsidianです（反映番号${revision} / コンテンツルート: ${contentRoot}）。`,
      unauthorized:
        "Nekote Blog: この端末の接続は無効になっています。接続を解除してから、もう一度接続してください。",
    },
    content: {
      heading: "記事",
      contentRoot: "コンテンツルート",
      contentRootDesc:
        "公開するノートをまとめるフォルダを選んでください。直下のposts/にあるノートは記事、pages/にあるノートは固定ページになります。選択するまで反映できません。",
      contentRootNotSelected: "（未選択）",
      imageImportFolder: "画像の取り込み先",
      imageImportFolderDesc:
        "サムネイル・カバー画像の選択で「画像ファイルを取り込む…」を選んだときの保存先フォルダです。",
      imageImportFolderDefault: "コンテンツルート直下のassets/（既定）",
      folderNotFound: (path: string) => `${path}（見つかりません）`,
      autoInsertFrontmatter: "Front Matterを自動挿入",
      autoInsertFrontmatterDesc:
        "posts/・pages/内で新しく作った空のノートと、対象外のフォルダから移動してきたノートに、公開用のFront Matter（draft: trueなど）を追加します。既存の値は変更せず、不足している項目だけを補います。",
    },
    publishing: {
      heading: "公開",
      lastPublish: "最終反映",
      lastPublishNever: "まだ反映していません。",
      lastPublishAt: (dateTime: string, revision: number) => `${dateTime}（反映番号${revision}）`,
      publish: publishAll,
      publishDesc:
        "コンテンツルートのposts/・pages/にあるノートと、ノートが参照するファイルを送ります。送信前に公開・下書きの件数を確認できます。",
      publishButton: "全体を反映",
    },
    advanced: {
      heading: "詳細",
      server: "接続先",
      serverLocked: "接続中は変更できません。変更するには一度接続を解除してください。",
      production: "本番",
      staging: "staging（検証用）",
    },
    notices: {
      connected: (blogTitle: string) => `Nekote Blog: 「${blogTitle}」に接続しました。`,
      denied: "Nekote Blog: 承認が拒否されました。",
      expired: "Nekote Blog: 承認の有効期限が切れました。もう一度お試しください。",
      disconnected: "Nekote Blog: 接続を解除しました。",
      disconnectedButNotRevoked: (reason: string) =>
        `Nekote Blog: この端末の接続情報を削除しましたが、サーバー側で接続を解除できませんでした（${reason.replace(/。$/, "")}）。ダッシュボードの端末一覧から解除してください。`,
      unknownReason: "原因不明",
      unexpectedError: "予期しないエラーが発生しました。しばらく待ってからお試しください。",
    },
  },

  publish: {
    selectContentRootFirst:
      "Nekote Blog: 先にObsidianの設定画面でコンテンツルートを選んでください。",
    checkingConnection: "接続を確認しています…",
    checkingPreviousPublish: "前回の反映の状況を確認しています…",
    retryingPreviousPublish: "Nekote Blog: 前回の反映状況を確認できません。自動で再試行します。",
    readingNotes: "ノートを読み取っています…",
    readingAssets: "参照ファイルを読み取っています…",
    started: (fileCount: number) =>
      fileCount > 0
        ? `Nekote Blog: ${fileCount}件のファイルの送信を開始しました`
        : "Nekote Blog: 反映を開始しました",
    cancelled: "Nekote Blog: 反映をキャンセルしました。",
    vaultRoot: "（vaultのルート）",
    quotedPath: (path: string) => `「${path}」`,
    blog: (title: string, subdomain: string) => `反映先: ${title}（${subdomain}.nekote.blog）`,
    scanConfirm: {
      noteTitle: "ノートを読み取りますか？",
      assetTitle: "参照ファイルを読み取りますか？",
      noteAmount: (contentRoot: string, count: number, size: string) =>
        `${contentRoot}のノート: ${count}件（${size}）`,
      assetAmount: (contentRoot: string, count: number, size: string) =>
        `${contentRoot}の参照ファイル: ${count}件（${size}）`,
      noteWarning: "対象フォルダが正しいか確認してください。",
      confirmLabel: "読み取る",
    },
    confirmPublish: {
      title: publishAll,
      summary: (publishedCount: number, draftCount: number) =>
        `公開${publishedCount}件 / 下書き${draftCount}件`,
      deletedArticles: "ブログから削除される記事",
      confirmLabel: "全体を反映する",
    },
    partial: {
      needsFullPublish,
      contentRootChanged: `Nekote Blog: コンテンツルートが変わっています。先に「${publishAll}」を実行してください。`,
      notAllowed: needsFullPublish,
      confirm: {
        title: "このノートだけ反映",
        summary: (title: string, path: string) => `「${title}」（${path}）`,
        draftNote: "下書きのため、ブログでは非公開になります。",
        note: "ノートの移動・改名・削除後は、全体を反映しないと以前の記事がブログに残ることがあります。",
        confirmLabel: "反映する",
      },
      anotherDevice: {
        detail: "ブログ上の記事を、この端末のノートの内容で上書きします。",
        confirmLabel: "このノートだけ反映する",
      },
      preflightCounts: (added: number, updated: number, unchanged: number) =>
        `追加${added}件 / 更新${updated}件 / 変更なし${unchanged}件`,
      reportApplied: "このノートを反映しました",
    },
    sameVault: {
      title: "接続済みのvaultと同じものですか？",
      serverContentRoot: (contentRoot: string) => `接続済みのコンテンツルート: ${contentRoot}`,
      confirmLabel: "同じvaultとして続ける",
    },
    differentVault: {
      title: "接続されているvaultと違います",
      intro: "ブログの全記事を、このvaultの内容に置き換えます。",
      warning: "切り替え後、取り込めなかった記事は取り込み直すまで表示されません。",
      confirmLabel: "このvaultで置き換える",
    },
    contentRootChange: {
      title: "コンテンツルートの変更",
      detail: (from: string, to: string) => `${from} → ${to}`,
      warning: "新しい反映対象にない記事は、ブログから削除されます。",
      confirmLabel: "変更して続ける",
    },
    overwrite: {
      publishedFromAnotherDevice: "他の端末から反映されています",
      anotherPublishApplied: "別の反映が完了しました",
      warning:
        "ブログをこのvaultの内容で上書きします。他の端末の変更を残すには、先にvaultを同期してください。",
      added: (count: number) => `追加${count}件`,
      updated: (count: number) => `更新${count}件`,
      deleted: (count: number) => `削除${count}件`,
      confirmLabel: "このvaultの内容で上書きする",
    },
    reasons: {
      sourceSwitch:
        "記事ソースを切り替え、ブログの全記事をこのvaultの内容に置き換えます。切り替え後、取り込めなかった記事は取り込み直すまで表示されません。",
      contentRootChanged: "コンテンツルートが変わります。",
      largeDelete: "ブログから削除される記事の件数を確認してください。",
      largeChange: "多数の記事が追加・更新されます。",
      largeUpload: "送信するファイルの合計サイズが大きくなっています。",
    },
    preflight: {
      initialTitle: "初めての反映",
      title: "反映内容の確認",
      articles: (publishedCount: number, draftCount: number) =>
        `反映する記事: 公開${publishedCount}件 / 下書き${draftCount}件`,
      draftPrefix: "［下書き］",
      article: (title: string, path: string) => `${title}（${path}）`,
      counts: (added: number, updated: number, deleted: number, unchanged: number) =>
        `追加${added}件 / 更新${updated}件 / 削除${deleted}件 / 変更なし${unchanged}件`,
      filesToSend: (count: number, size: string) => `送信するファイル: ${count}件（${size}）`,
      confirmLabel: "反映する",
      replaceLabel: "全記事を置き換える",
    },
    report: {
      applied: "反映しました",
      appliedCount: (count: number) => `${count}件の記事を反映しました`,
      someFailed: "一部の記事を反映できませんでした",
      previous: {
        applied: "前回の反映が完了しました（全体）",
        partialApplied: "前回の反映が完了しました（ノート1件）",
        someFailed: "前回の反映で一部の記事を反映できませんでした",
        failed: "前回の反映に失敗しました",
        applying: "前回の反映を処理しています",
        unconfirmed: "前回の反映結果を確認できませんでした",
        retry: "今回は新たに送信していません。変更を反映するには、もう一度実行してください。",
        wait: "今回は新たに送信していません。しばらく待ってから、もう一度反映を実行してください。",
      },
      counts: {
        succeeded: (count: number) => `成功${count}件`,
        failed: (count: number) => `失敗${count}件`,
      },
      failed: "反映できませんでした",
      applying: "Nekote Blogで反映しています",
      unconfirmed: "反映結果を確認できませんでした",
      applyingDetail: "送信は完了しました。次に反映を実行すると、まず今回の処理状況を確認します。",
      stopped: "反映を中止しました",
      uploadStopped: "ファイルの送信が途中で止まりました",
      uploadProgress: (uploaded: number, total: number) =>
        `${total}件中${uploaded}件は送信済みです。もう一度反映すると、残りのファイルから送ります。`,
      unchanged: "公開中の記事は変わっていません。",
    },
    modeMismatch: `反映する範囲を確認できなかったため、ノート本文や参照ファイルの送信を中止しました。プラグインを更新するか、「${publishAll}」を実行してください。`,
    pushInProgress:
      "Nekote Blog: 前回の反映を処理しています。少し待ってからもう一度実行してください。",
    unexpectedError: "Nekote Blog: 予期しないエラーが発生しました。",
  },

  push: {
    begin: "反映の内容を確認しています…",
    upload: "ファイルを送信しています…",
    finalize: "送信内容を確認しています…",
    apply: "ブログへ反映しています…",
    retrying: "しばらく待ってから再試行します…",
  },

  scan: {
    tooManyMarkdown: (count: number, limit: number) =>
      `公開対象のノートが${count}件あり、上限の${limit}件を超えています。`,
    markdownTooLarge: (limit: string, path: string) =>
      `ノートのサイズが上限（${limit}）を超えています: ${path}`,
    tooManyAssets: (count: number, limit: number) =>
      `参照ファイルが${count}件あり、上限の${limit}件を超えています。`,
    assetTooLarge: (limit: string, path: string) =>
      `参照ファイルのサイズが上限（${limit}）を超えています: ${path}`,
    caseCollision: (first: string, second: string) =>
      `大文字小文字だけが違うパスは同時に扱えません。どちらかの名前を変えてください: ${first} / ${second}`,
    normalizationCollision: (first: string, second: string) =>
      `同じ名前として扱われるファイルが2つあります。どちらかの名前を変更してください: ${first} / ${second}`,
    unsupportedPathCharacters: (path: string) => `パスに使えない文字が含まれています: ${path}`,
    notPublishTarget: (path: string) => `このノートは公開対象ではありません: ${path}`,
    unreadable: (path: string) =>
      `ファイルを読み取れませんでした。クラウド同期が終わっていない可能性があります。すべてのファイルを端末へダウンロードしてから、もう一度実行してください。対象: ${path}`,
    vaultChanged: "反映の途中でvaultの内容が変わりました。もう一度同じ操作を実行してください。",
  },

  normalize: {
    nestedCallout: "入れ子のコールアウトは通常の引用に変換しました。",
    unsupportedCalloutType: (identifier: string) =>
      `対応していない種類のコールアウト「${identifier}」は「note」に変換しました。`,
    noteEmbed: "ノートの埋め込みは展開せず、リンクにしました。",
    unresolvedLink: (linkpath: string) =>
      `リンク先が見つからなかったため、文字だけを残しました: ${linkpath}`,
    unresolvedHeading: (heading: string) =>
      `指定された見出しへのリンクを作成できませんでした: ${heading}`,
    unusablePathCharacters: (path: string) =>
      `パスに使えない文字が含まれているため、この参照を除外しました: ${path}`,
    blockReferenceTextOnly:
      "同じノート内のブロック参照はリンクにできないため、文字だけを残しました。",
    blockReferenceToTop: "ノート名を指定したブロック参照は、記事の先頭へのリンクに変換しました。",
    unpublishedNoteLink: (path: string) =>
      `公開対象外のノートへのリンクは文字だけを残しました: ${path}`,
    svgTextOnly: (path: string) =>
      `SVGは公開できないため、リンクや埋め込みを外して文字だけを残しました: ${path}`,
    unsupportedFormatTextOnly: (path: string) =>
      `対応していない形式のファイルは、リンクや埋め込みを外して文字だけを残しました: ${path}`,
    ignoredOption: (option: string) =>
      `リンクの「#」以降の指定はNekote Blogでは表せないため無視しました: ${option}`,
    imageSizeIgnored: "画像のサイズ指定は無視しました。",
    outsideVault: (text: string) => `vaultの外を指す参照は取り込めません: ${text}`,
    referencedFileNotFound: (path: string) => `本文が参照するファイルが見つかりません: ${path}`,
    svgDropped: (path: string) =>
      `SVGは公開できないため、このファイルを取り込みませんでした: ${path}`,
    tooManyAssets: (limit: number) =>
      `本文が参照するファイルが${limit}件を超えています。参照ファイルを減らしてください。`,
    assetLimitReached:
      "参照ファイルの数が上限に達したため、Front Matterで指定した画像のうち上限を超えたものを除外しました。",
    frontmatterImageUnusableUrl: (key: string) =>
      `Front Matterの${key}には相対パスかhttpsのURLを指定してください。今回はこの画像を反映対象から外しました。`,
    frontmatterImageUnresolved: (key: string, value: string) =>
      `Front Matterの${key}で指定された画像の場所を特定できなかったため、この画像を反映対象から外しました: ${value}`,
    frontmatterImageNotRaster: (key: string, value: string) =>
      `Front Matterの${key}にはPNG・JPG・JPEG・GIF・WebP・AVIFの画像を指定してください。今回はこの画像を反映対象から外しました: ${value}`,
    frontmatterImageNotFound: (key: string, path: string) =>
      `Front Matterの${key}で指定された画像が見つからなかったため、この画像を反映対象から外しました: ${path}`,
    frontmatterUnreadable: "Front Matterを読み取れませんでした。",
  },

  frontmatter: {
    missingClosingDelimiter: "Front Matterを閉じる区切り（---）がありません。",
    mustBeString: (key: string) => `Front Matterの${key}は文字列で指定してください。`,
    invalidYaml: "Front MatterのYAMLを読み取れませんでした。",
    mustBeMapping: "Front Matterはキーと値の並びで書いてください。",
    draftMustBeBoolean: "Front Matterのdraftはtrueかfalseで指定してください。",
  },

  api: {
    unreadableResponse: "サーバーの応答を読み取れませんでした。",
    emptyResponse: "サーバーの応答が空でした。",
    unsupportedVersion:
      "このバージョンのプラグインには対応していません。プラグインを更新してください。",
    unauthorized: "接続が無効です。Obsidianの設定画面から接続し直してください。",
    unreachable: "サーバーへ接続できませんでした。通信状況を確認してください。",
    httpError: (status: number) => `サーバーからエラーが返りました（HTTP ${status}）。`,
  },

  connection: {
    unreachable: "サーバーへ接続できませんでした。",
  },

  vault: {
    unreadableFile: (path: string) => `ファイルを読み取れませんでした: ${path}`,
  },

  confirmModal: {
    cancel: "キャンセル",
  },

  reportModal: {
    errors: "反映時のエラー",
    noteErrors: "ノート内のエラー",
    warnings: "お知らせ",
    conversions: (count: number) => `${count}件の記事に変換時のお知らせがあります。`,
    article: (title: string, count: number) => `${title}（${count}件）`,
  },

  imageModal: {
    importItem: "画像ファイルを取り込む…",
    unsupportedFormat: "Nekote Blog: 対応形式はPNG・JPG・JPEG・GIF・WebP・AVIFです。",
    importFailed: "Nekote Blog: 画像を取り込めませんでした。",
    thumbnail: {
      placeholder: "サムネイルにする画像を選ぶ…",
      applied: "Nekote Blog: サムネイルを設定しました。",
      failed: "Nekote Blog: サムネイルを設定できませんでした。",
    },
    cover: {
      placeholder: "カバー画像を選ぶ…",
      applied: "Nekote Blog: カバー画像を設定しました。",
      failed: "Nekote Blog: カバー画像を設定できませんでした。",
    },
  },

  list: {
    andMore: (count: number) => `ほか${count}件`,
  },
} satisfies LocaleStrings;
