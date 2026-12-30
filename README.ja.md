[English](README.md)

<a id="tilia"></a>

# Tilia

Tilia は、Web 上でインタラクティブな地図や地理空間アプリケーションを構築するための、拡張可能なフレームワークです。[Leaflet 2](https://leafletjs.com/) をベースとしており、静的ファイルだけで配信できます。背景地図のタイルや一部のオプション機能は外部サービスを利用します。

> 初期アルファ版です。APIや動作は予告なく変更されることがあります。

<a id="overview"></a>

## 概要

Tilia は単独のビューアとして構成できるほか、ブログや CMS への地図の埋め込みや、独自の地図アプリケーションの開発にも利用できます。小さなランタイムと任意のプラグインを組み合わせて、必要なデータ形式、表示、操作部品を選べます。また、同じページに複数の独立した地図を配置できます。

- **対応形式：** GPX と JPEG（EXIF）に対応しています。GPX のトラック（`<trk>`）、ルート（`<rte>`）、ウェイポイント（`<wpt>`）はポリラインやマーカーで、JPEG 写真は EXIF の GPS 座標にマーカーで表示します。GPS 座標がない写真でも、撮影時刻に対応する GPX データがあれば位置を推定できます。
- **レイヤーパネル：** プラグインを有効にするだけで、読み込んだデータをレイヤーとして表示・非表示できるパネルを利用できます。独自の UI を実装する必要はありませんが、公開 API を使って独自の UI を作ることもできます。
- **柔軟な入力：** アプリケーションからファイルを読み込むほか、ファイル選択、URL 入力、クエリパラメーター、ドラッグ＆ドロップを追加できます。
- **拡張性：** 地理空間データの閲覧・編集・探索に必要な機能をプラグインで組み合わせたり、独自のプラグインで機能を追加したりできます。
- **ビルド不要：** ブラウザの ES Modules から、組み込みプラグインや独自プラグインを直接利用できます。

[公開サンプル](https://hiroaki.github.io/Tilia/samples/)をお試しください。

<a id="quick-start"></a>

## クイックスタート

リポジトリをクローンまたはダウンロードし、そのルートを任意の静的 HTTP サーバーで配信します。

Node.js が利用できる場合は、同梱のスクリプトを `npm install` なしで使えます。リポジトリを `http://127.0.0.1:8010` で配信します。別のポートで起動する場合は `npm run serve -- 3000` のように指定できます：

```bash
npm run serve
```

Python を利用する場合は、次のコマンドでも起動できます：

```bash
python3 -m http.server 8010
```

起動したサーバーの `/samples/`（例：`http://127.0.0.1:8010/samples/`）を開き、ビューアまたは埋め込み例を選びます。ページは HTTP または HTTPS で配信してください。Tilia は ES Modules で構成されているため、`file://` で直接開くとブラウザがモジュールを読み込めません。

<a id="basic-usage"></a>

## 基本的な使い方

<a id="show-a-map"></a>

### 地図を表示する

次の HTML コードをリポジトリのルートに `example.html` として保存し、ブラウザで HTTP サーバー経由で開きます。

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Tilia map</title>
  <link rel="stylesheet" href="./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.css" />
  <script type="importmap">
  {
    "imports": {
      "leaflet": "./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.js"
    }
  }
  </script>
</head>
<body>
  <div id="map" style="height: 400px;"></div>
  <script type="module">
    import { createDefaultTiliaApp } from "./src/index.js";

    const app = createDefaultTiliaApp("map");
    await app.ready;
  </script>
</body>
</html>
```

`createDefaultTiliaApp` には既存の要素またはその ID を指定します。地図を配置する要素には高さを設定してください。この構成では地図だけが表示されます。GPX や写真などを読み込むには、対応するプラグインを追加します。

<a id="add-plugins"></a>

### プラグインを追加する

`plugins` オプションで、利用するプラグインを指定します。代表的な組み合わせを三つ紹介します。

<a id="embed-a-gpx-map"></a>

#### GPX 地図を埋め込む

`example.html` を編集し、モジュールスクリプトを次の内容に置き換えると、GPX の読み込みと描画が有効になります。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer"],
});
await app.ready;

// このあとに GPX ファイルを app.load(file) で読み込みます。埋め込みサンプルを参照してください。
```

[埋め込みサンプル](samples/embed/index.html)に、URL からファイルを読み込む完全な例があります。この利用法は CMS などの再利用可能なテンプレートに適しています。

<a id="build-a-viewer"></a>

#### ユーザーがファイルを読み込むビューアを作る

ユーザーが表示するデータを選べるようにするには、入力用のプラグインを追加します。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-input", "tilia-gpx-renderer",
    "tilia-file-import", "tilia-url-import", "tilia-dropzone",
  ],
});
await app.ready;
```

地図上にファイル選択と URL 入力の操作部品が追加され、地図全体にファイルをドラッグ＆ドロップできるようになります。URL から読み込む場合は、配信元のサーバーがクロスオリジンのリクエストを許可している必要があります。

完全な例は[ビューアのサンプル](samples/viewer/index.html)を参照してください。

<a id="add-photos-or-viewer-controls"></a>

#### 写真やビューアの操作部品を追加する

JPEG を表示するには Photo 系のプラグインを追加します。

ポップアップ、レイヤーパネル、標高表示、設定画面も、それぞれ対応する UI プラグインで追加できます。

次の例は、前の例に Photo とポップアップのプラグインを加えたものです。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [
    // GPX 関連
    "tilia-gpx-input", "tilia-gpx-renderer", "tilia-gpx-ui",
    // JPEG 写真
    "tilia-jpeg-input", "tilia-photo-renderer", "tilia-photo-ui",
    // 選択の強調表示（ポップアップ表示）
    "tilia-map-selection-presenter",
    // ユーザー入力
    "tilia-file-import", "tilia-url-import", "tilia-dropzone",
    // その他レイヤーパネル、標高、設定などを追加できます。プラグインガイドを参照してください。
  ],
});
await app.ready;
```

写真ビューアの詳しい構成は、[プラグインガイドの「写真」](docs/PLUGINS.ja.md#photos)を参照してください。

<a id="plugins"></a>

## プラグイン

アプリケーションに必要な機能を選びます。

| 機能グループ | 提供する機能 |
| --- | --- |
| GPX と写真 | データ読み込み、地図描画、GPX 地点記号、形式ごとの UI |
| ビューア操作 | 選択ポップアップと強調表示、レイヤー、標高、設定、ステータス |
| 入力 | ファイル選択、リモート URL、クエリパラメーター、地図へのドラッグ＆ドロップ |
| 背景地図 | 地図選択と、任意の地理院地図・OpenTopoMap プロバイダー |
| 編集と出力 | GPX データの作成・編集・出力 |
| 地図からの探索 | 距離標、経路検索、公共交通情報、ストリートビューへのリンク |

[Tilia プラグインガイド](docs/PLUGINS.ja.md)に、利用できるプラグインの一覧、依存関係、設定・使い方の例と個別ガイドへのリンクをまとめています。独自プラグインやインストール・後処理の契約は [Tilia プラグイン開発](docs/PLUGIN-OPERATIONS.ja.md)を参照してください。[Tilia アーキテクチャ](docs/ARCHITECTURE.ja.md)では設計原則と各構成要素の寿命を説明しています。公開 API、エラー、アプリケーションのライフサイクルは [Tilia API リファレンス](docs/API.ja.md)を参照してください。

<a id="deployment"></a>

## 配置

地図アプリとなる HTML ページと、それが利用する Tilia コンポーネント（`src/`、`plugins/`） を静的ホスティングで配信します。 `src/` と `plugins/` は同じ親ディレクトリに並べて置き、ページの import map、CSS、`src/index.js` のパスをそれに合わせる必要があります。バンドラー、ビルド処理、npm インストールは不要です。

<a id="trust-model"></a>

## 信頼モデル

Tilia はブラウザ内で動作します。プラグインは通常のページ JavaScript として実行されるため、信頼できるコードだけを読み込んでください。リモート読み込みはサーバーの CORS ポリシーに依存し、適切な許可がなければ失敗します。

<a id="contributing"></a>

## コントリビュート

不具合の報告や、文書・機能の改善へのご協力を歓迎します。

- 大きな動作変更や新機能は、先に [Discussions](https://github.com/hiroaki/Tilia/discussions) で相談してください。
- プルリクエストの変更内容は一つの目的に絞り、`develop` ブランチを対象にしてください。
- 提出前にテストが通ることを確認してください。
- 貢献にはプロジェクトのライセンスが適用されます。

テストコマンドとローカルでの確認方法は [Tilia の開発](docs/DEVELOPMENT.ja.md)を参照してください。

<a id="license"></a>

## ライセンス

Tilia は [0BSDライセンス](LICENSE)で提供されています。
