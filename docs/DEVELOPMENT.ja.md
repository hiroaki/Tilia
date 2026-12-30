[English](DEVELOPMENT.md)

<a id="developing-tilia"></a>

# Tiliaの開発

このガイドは、Tilia本体、同梱プラグイン、サンプル、文書を変更する開発者向けです。アプリケーションへの組み込みは[README](../README.ja.md)と[Tiliaプラグインガイド](PLUGINS.ja.md)、プラグインの契約と実装例は[Tiliaプラグインの開発](PLUGIN-OPERATIONS.ja.md)ガイドを参照してください。

TiliaはブラウザのES Modulesを直接利用します。サンプルの実行にビルドは不要です。Node.jsは開発サーバーとテストツールの実行に使います。

<a id="set-up-the-repository"></a>

## リポジトリの準備

リポジトリのルートで、**Node.js 24.22.1 と npm 11.19.1** を使って次のコマンドを実行してください。[package.json](../package.json) の `volta` で両方のバージョンを固定しています。`engines.node` の許容範囲は `>=24.22.1 <25` です。[CIワークフロー](../.github/workflows/test.yml) は Node.js 24.22.1 を指定し、npm のバージョンは個別に指定していません。

ロックファイルに従って依存関係をインストールし、スモークテスト用のブラウザを用意します。

```bash
npm ci
npx playwright install chromium
```

Linuxでブラウザのシステムライブラリも必要な場合は、代わりにCIと同じコマンドを使います。

```bash
npx playwright install --with-deps chromium
```

ローカルとCIの両方で、`npm ci`は`package-lock.json`を更新せず、その内容に従ってインストールします。依存関係の宣言を意図的に変更する場合は`npm install`を使い、`package.json`と`package-lock.json`の両方を確認してください。

Node依存関係にはテストツールとNodeテスト用のLeaflet `2.0.0-beta.6`が含まれます。サンプル・テストページのimport mapとCSSはすべて同梱の`src/map/vendor/leaflet/2.0.0-beta.6/`を参照し、JPEG処理時には`src/photo/vendor/exifr/7.1.3/lite.esm.js`を遅延読み込みします。ブラウザ配信にビルドやnpmインストールは不要です。地図タイルやリモートサービスの接続要件は従来どおりです。[取得元・検証・更新方法](DEPENDENCIES.ja.md)を参照してください。

<a id="find-the-right-component"></a>

## 変更する構成要素を探す

| 場所 | 責務 |
| --- | --- |
| `src/index.js`, `src/app.js` | 公開エクスポートとアプリケーションの生成 |
| `src/application-composition.js` | 起動、アプリケーションの操作権限、終了処理の調整 |
| `src/ownership/`, `src/extensions/`, `src/plugins/runtime/` | 所有リソースの寿命、拡張契約、プラグインのインストール |
| `src/entries/`, `src/domains/`, `src/selection/` | エントリーの識別、不変のドメインビュー、コマンド、意味上の選択 |
| `src/rendering/`, `src/map/`, `src/interactions/`, `src/ui/` | 描画世代、地図基盤、操作、UIホスト |
| `src/gpx/`, `src/photo/`, `src/plugins/` | 形式ごとの動作と、同梱のドメイン・入力・レンダラー・UIプラグイン |
| `src/builtins.js` | 公式`tilia-*`の遅延カタログ、ID、必須依存関係 |
| `plugins/` | 任意のツールと背景地図プロバイダー |
| `samples/` | 動作するビューア、埋め込み、エディタの例 |
| `tests/`, `tests/smoke/`, `tests/fixtures/`, `tests/samples/` | 単体・契約テスト、ブラウザの操作フロー、テストデータとページ |
| `docs/` | 公開の開発・組み込み文書 |

所有権、選択、描画の動作を変更する前に[アーキテクチャ（英語）](ARCHITECTURE.md)を読んでください。汎用の仕組みは基盤に、形式固有の方針はドメインプラグインとその利用側に置きます。ドメインのスナップショットが正となるデータであり、Leafletレイヤーは置き換え可能な表示です。

同梱プラグインを追加・変更するときは、定義とカタログのメタデータを併せて確認してください。必須依存関係を一致させ、任意の実装は遅延読み込みを維持します。利用者向けオプションや機能の組み合わせが変わる場合は[プラグインガイド](PLUGINS.ja.md)も更新してください。

<a id="local-server"></a>

## ローカルサーバー

同梱の静的サーバーを起動します。

```bash
npm run serve -- 8010
```

次のページを開けます。

- [サンプル一覧](http://127.0.0.1:8010/samples/)
- [ビューア](http://127.0.0.1:8010/samples/viewer/index.html)
- [埋め込みギャラリー](http://127.0.0.1:8010/samples/embed/index.html)
- [エディタ](http://127.0.0.1:8010/samples/editor/localhost.html)

サーバーは現在の作業ディレクトリをルートとし、標準では`127.0.0.1`で待ち受けます。ビルドやページの自動再読み込みは行いません。編集後はブラウザを更新してください。終了はCtrl+Cです。引数でポートを指定し、省略時は`8010`になります。環境変数`HOST`と`PORT`にも対応し、コマンドラインのポートが`PORT`より優先されます。

モジュールやファイルの読み込みには、`file://`ではなくHTTPを使います。同梱サーバーは静的ファイルを配信するもので、経路計算サービスではありません。ツールがリモートサービスを必要とする場合は、文書化されたプラグインオプションで設定してください。

<a id="unit-tests"></a>

## 単体テスト

Vitestのテスト一式を実行します。

```bash
npm test
```

[Vitest設定](../vitest.config.js)は、通常の単体・契約テストを`unit`、`tests/samples/`の静的サンプル検証を`samples`に分離しています。`npm test`は両方を実行し、ブラウザ用の`.spec.js`は収集しません。単体・契約テストでは、解析とシリアライズ、ドメインのコマンドとクエリ、選択、プラグインの計画・セットアップ・削除、リソースの所有、描画、入力・UIヘルパーを確認します。制御可能なプロバイダーやブラウザの代替実装を使うものも多く、実ブラウザでの検証を置き換えるものではありません。

作業中は関連するファイルやテスト名を指定できます。

```bash
npm test -- tests/plugin-runtime.test.js tests/plugin-context.test.js
npm test -- tests/application-destroy.test.js -t "destroy"
```

`npm test`は一度実行して終了します。変更を監視して再実行する場合は、明示的に次を使います。

```bash
npx vitest tests/plugin-runtime.test.js
```

[ランタイムテスト](../tests/plugin-runtime.test.js)、[Scopeテスト](../tests/ownership-scope.test.js)、[ドメイン基盤テスト](../tests/domain-foundation.test.js)には、対象を絞った契約検証用の構成例があります。そこで使う内部コンストラクターはテスト用の仕組みであり、公開アプリケーションAPIの代替ではありません。

<a id="smoke-tests"></a>

## スモークテスト

ブラウザのテスト一式を実行します。

```bash
npm run test:smoke
```

[Playwright設定](../playwright.config.js)は`tests/smoke/`と`tests/samples/`のブラウザテストを分類して検出し、`http://127.0.0.1:4173`で同梱サーバーを起動します。標準ではChromiumをヘッドレスで使い、テストを並列実行できます。手動で別のサーバーを起動する必要はありません。ローカルでは同じアドレスの既存サーバーを再利用でき、CIでは自分でサーバーを起動します。古いファイルを使っているように見える場合は、既存サーバーがどのチェックアウトを配信しているか確認してください。

検証対象には次が含まれます。

- ビューア・埋め込みの起動、ファイル・URL・ドロップ入力、写真のGPS・位置推定、背景地図選択、設定、標高。
- 意味上の選択、描画の置き換え、操作、所有されるUIリソース。
- エディタのドラッグ、矩形選択、独立した下書きの描画、Save Copy、出力、一時的な GPX 文書の描画抑制。
- 公開アプリケーションの破棄と同一コンテナーでの再作成（SVG／Canvas）、処理中の経路・入力作業、プレビューURL、スタイル、リスナーの後処理。

一部のテストタイトルやfixture内部の識別子には、過去の開発工程名が残っています。これらの回帰テストは現在の契約を検証します。工程名は公開APIのバージョンを示すものではありません。古いテスト用ページの一部は、基盤を分離して検証するために内部のcompositionやMapを注入します。ホスト側の公開生成方法は引き続き`createDefaultTiliaApp`です。[アプリケーションのライフサイクルテスト](../tests/smoke/application-lifecycle.spec.js)は、この公開境界を検証します。後処理の検証では、Leafletの共有documentリスナーや無関係なページ所有リソースを、アプリケーション所有のリスナーと区別してください。

操作フローを指定したり、検出されるテストを一覧表示したりできます。

```bash
npm run test:smoke -- tests/smoke/viewer-file-import.spec.js
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js
npm run test:smoke -- --list
```

画面を表示するブラウザや、並列数を減らした実行には次を使います。

```bash
npm run test:smoke -- tests/smoke/viewer-file-import.spec.js --headed
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js --workers=1
```

### テスト用ページと依存関係の規則

- `tests/*.test.js`は通常の単体・契約テスト、`tests/smoke/*.spec.js`はブラウザの結合・回帰テストです。fixtureやhelperを経由する場合も、`samples/`への読み込み・import・fetch・画面遷移は禁止です。
- `tests/fixtures/`にはテスト専用HTML、起動処理、素材を配置します。テスト用ページのディレクトリ名は、`gpx-photo-layers/`や`rendering-recovery/`のように検証対象を表します。Viewer・Editorの回帰用ページは専用の構成を持ち、実際の`src/`・`plugins/`を読み込みます。本番実装をテストへコピーしません。
- `tests/samples/`は公開サンプル自体の検証です。Viewer・Embed・Editorの起動、複数タイムゾーンでのEmbedの時差検証、ライブ交通の探索、サンプルの静的監査などを扱います。公開サンプルに依存するhelperもここに配置します。回帰テストの代用にはしません。

テストファイル名は機能と検証対象を表す名前にします。例えば、`tests/`配下で`live-transit`を検索すると、契約テストとサンプルの操作テストを探せます。ブラウザテストをタイトルから探すには`npm run test:smoke -- --list`を実行し、`--list`を該当ファイルのパスに置き換えて実行します。

fixtureは必要最小限で、結果が決定的になり、検証対象に合わせて作られたものにしてください。対象の本番動作を検証するために必要なデータ、DOM要素、初期化処理だけを含めます。サンプルページ全体のコピーや大きなバイナリ素材の追加は、その特性が検証に不可欠な場合に限ります。小さな合成データで十分ならそれを使い、意味のあるエッジケースと回帰カバレッジを維持し、自明でないfixture要件は文書化してください。HTMLのテスト用ページは実際の本番モジュール・プラグインを読み込み、動作を再実装しません。大きなGPXや実データを使う場合は、その複雑さを必要とする検証目的が必要です。

テストはTiliaの責務と統合契約を検証し、外部ライブラリの内部動作のテストを重複させないでください。Tilia固有の変換・検証・表示を確認するときは、制御した依存先の戻り値やモックを優先します。実際の依存先や最小限のバイナリ入力は、Tiliaとの連携やブラウザAPIとの相互作用そのものが検証対象の場合に使います。JPEG／EXIFの解析はexifrの責務です。Tiliaでは返されたメタデータの扱いを中心に検証し、実画像は統合境界とFileReaderのライフサイクルの検証に使います。

サンプル検証はコピーではなく実際のサンプルページを対象にし、起動・初期化・代表的な利用者向け機能を確認します。公開サンプルの変更はサンプル検証に影響しても、通常の回帰テストには影響させないでください。

Vitestは`unit`と`samples`、Playwrightは`regression`と`samples`のプロジェクトに分離しています。`npm test`と`npm run test:smoke`は各ランナーの両分類を実行し、CIも同じコマンドで全分類を検証します。`npm test -- --project=unit`、`npm run test:regression`、`npm run test:samples`で分類を選択できます。既存の`test:smoke:phase4*`コマンドも維持します。

静的サーバーはリポジトリ直下を配信するため、fixtureと実際の本番モジュールをHTTPで読み込めます。Playwrightの起動確認先は`/tests/fixtures/application-lifecycle.html`です。公開サンプル同期は`samples/`・`src/`・`plugins/`だけをコピーします。`tests/`は公開対象に追加しないでください。

Photoの通常回帰テストは`tests/helpers/photo-exif.js`で外部exifrの戻り値だけを差し替え、実際のTiliaの変換・検証・推定・表示を確認します。`tests/fixtures/photo-exif.jpg`は2×1ピクセルの合成画像で、実exifrとの受渡しとFileReaderの取消・破棄契約だけに使います。時差用GPXは4点、Editorは本番プラグインを直接起動する専用ページです。[fixtureの用途と利用先](../tests/fixtures/README.md)を参照してください。公開サンプルの写真・GPX・Editorには依存しません。

<a id="inspect-failures"></a>

### 失敗を調べる

タイムアウトを変更する前に、最初に失敗したアサーション、ページのエラー、失敗したモジュールや通信のリクエストを確認してください。ブラウザの実行ファイルがないというエラーは、Playwrightのブラウザインストールを省略した場合や、ツール更新後に再インストールが必要な場合に発生します。

結果の素材は`test-results/`に保存されます。トレース設定は`on-first-retry`ですが、リポジトリでは再試行回数を設定していないため、通常実行でトレースが必ず保存されるわけではありません。調査時は明示的に取得します。

```bash
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js --trace=retain-on-failure --reporter=html
npx playwright show-report
```

HTMLレポートは`playwright-report/`に保存されます。結果とレポートの両ディレクトリはGitの対象外です。ローカルの標準レポーターはコンソールの一覧表示です。CIはHTMLと一覧の両方を使い、テスト失敗時もHTMLレポートのアップロードを試みます。

| 症状 | 確認する内容 |
| --- | --- |
| サーバーが起動しない | ポートの空きと作業ディレクトリ。再利用されるサーバーがこのチェックアウトを配信しているか |
| サンプルが空白／モジュールエラー | ブラウザコンソール、import mapのパス、ローカルvendorアセット、LeafletのCSS |
| リモートファイルを読み込めない | HTTPステータス、配信元のCORS、対応する入力ハンドラーのインストール |
| JPEGを読み込めない | 固定ローカルexifrバンドルの配信（MIME type・CSPを含む）、Photoと入力プラグイン |
| テスト用ページでは動くがサンプルでは失敗 | 公開ファクトリーの設定、実際のプラグイン構成、実DOM・Leafletの動作、リソース破棄 |

<a id="practical-scope"></a>

## 検証の範囲と方針

まず変更に関係する確認を行い、実行時の動作に影響するコードを提出する前に単体・ブラウザ両方の一式を実行してください。文書だけの変更では、コマンド、API例、相対リンクと見出し、参照ファイルを確認します。例やAPIの説明が変わる場合は、関連する動作も検証してください。

観察できる動作とリソースの所有を確認するテストを使います。

- 偶発的なUIマークアップより、確定したデータ、リビジョン検証、意味上の選択、操作フロー全体を確認する。
- 非同期処理では、完了前のキャンセルや破棄を検証し、遅れて返った結果が終了済みの所有者に新しい状態を公開しないことを確認する。
- ライフサイクルでは、正常な破棄に加え、途中のセットアップ失敗、利用側とプロバイダーの依存順序、後処理失敗を確認する。
- エディタでは、独立した下書きと元エントリーを区別し、元の削除が下書きの巻き戻しにならないことを確認する。
- ネイティブのポインターイベント、Leaflet、DOMフォーカス、FileReader、オブジェクトURLの寿命に依存する変更にはブラウザテストを追加する。

リモートの結果を検証するときは、決まったテストデータやリクエストの差し替えを使ってください。レンダラーがないことと、意味上のデータがないことを混同しないでください。内部の純粋なヘルパーも、実際の機能を支えるものは検証を維持します。たとえばオフラインの写真位置推定ヘルパーは正規化されたGPX文書を受け取りますが、公開エクスポートや可変エントリー用の互換ブリッジではありません。独立した`createBaseMap`にも専用テストがありますが、アプリケーションへの外部Map注入を可能にするものではありません。

<a id="prepare-a-contribution"></a>

## 貢献を提出する

[READMEの貢献方針](../README.ja.md#contributing)に従い、変更を絞って`develop`ブランチを対象にしてください。大きな機能や動作の変更は先に相談します。

提出前に次を確認してください。

1. 契約が変わる場合は公開APIのエクスポートとプラグインのメタデータを確認する。
2. 適切な公開文書を更新する。入門的な使い方はREADME、機能設定はプラグインガイド、シグネチャと戻り値はAPI、拡張契約はプラグイン開発、構成要素の責務はアーキテクチャに記載する。
3. 相対リンクとサンプルのパスを確認する。公開文書は一時的な実装メモに依存させない。
4. 必要な確認を実行し、環境の制約や実行しなかったテストも含めて、検証内容を記載する。
5. 差分を見直し、無関係な変更、生成ファイル、依存関係の変更を確認する。

リポジトリには`build`、`lint`、`typecheck`というスクリプトはありません。実行した確認として挙げないでください。現在の[CIワークフロー](../.github/workflows/test.yml)はUbuntuとNode.js 24.22.1を使い、`npm test`、システム依存関係を含むChromiumのインストール、スモークテストを実行します。プルリクエスト、`main`へのpush、手動実行で起動します。対象を絞ったローカル確認に成功しても、CI全体の実行に代わるものではありません。

第三者プラグインは固定`plugins/<id>/loader.js`規約を使い、公式カタログには追加しません。`src/plugins/runtime/discovery.js`がURL生成・import・定義検証を担当し、runtimeがsetup前に依存メタデータを収集します。監査は公開入口と各外部loaderの独立グラフを検査します。配置・統合方法は[開発ガイド](PLUGIN-OPERATIONS.ja.md)を参照してください。
