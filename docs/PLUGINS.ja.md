[English](PLUGINS.md)

<a id="tilia-plugin-guide"></a>

# Tiliaプラグインガイド

このガイドでは、リポジトリの組み込み21件と第三者6件のプラグインと、それらを組み合わせるアプリケーション側のオプションを説明します。組み込みのIDと依存は[公式カタログ](../src/builtins.js)、第三者のIDと依存は各`plugins/<id>/loader.js`が基準です。ランタイムは必須依存先を利用側より先にインストールします。あるプラグインを指定しても、その機能グループのすべてが自動でインストールされるわけではありません。

<a id="choosing-plugins"></a>

## プラグインを選ぶ

データ形式ごとに、必要な部分を選びます。

| 部分 | GPX | 写真 | 用途 |
| --- | --- | --- | --- |
| ドメイン | `tilia-gpx-domain` | `tilia-photo-domain` | データエントリーを所有し、コマンドとクエリを公開 |
| レンダラー | `tilia-gpx-renderer` | `tilia-photo-renderer` | エントリーを地図に表示 |
| 入力 | `tilia-gpx-input` | `tilia-jpeg-input` | ファイルを読み、エントリーを作成 |
| UI提供 | `tilia-gpx-ui` | `tilia-photo-ui` | 形式ごとのレイヤー行とポップアップ内容を追加。写真行には時刻解釈の操作を含む |

入力、レンダラー、UIはそれぞれのドメインを必須とし、自動インストールします。ドメインだけではファイルの解析も描画も行いません。UI提供にはホストが必要です。レイヤー行は`tilia-layers`、選択ポップアップと強調表示は`tilia-map-selection-presenter`が受け持ちます。これらのホストは形式ごとの提供プラグインをインストールしません。

ファイル選択、URL、クエリ、ドロップのプラグインは入力の経路です。自分でGPXやJPEGを解析せず、インストール済みのハンドラーに振り分けます。ドメインとレンダラーが導入済みでも、対応する入力プラグインが必要です。

<a id="installation-and-configuration"></a>

## インストールと設定

[README](../README.ja.md#basic-usage)の依存関係設定に従い、`src/index.js`からimportします。以下の例は、その設定とサイズを持つ`map`コンテナーを前提にしています。ページの場所に合わせてimportパスを調整してください。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer", "tilia-url-import"],
  pluginOptions: {
    "tilia-url-import": { timeoutMs: 15000, maxBytes: 10 * 1024 * 1024 },
  },
});
await app.ready;
```

`plugins`を省略するとプラグインは有効になりません。カタログは実装を遅延読み込み可能にするもので、全項目を有効にするものではありません。`plugins`には`[idOrDefinition, options]`と`{ plugin: idOrDefinition, options }`も指定できます。文字列は`pluginOptions[id]`を使い、配列・オブジェクト形式は自分のオプションを使います。`pluginOptions`とのマージは行いません。

動的にインストールする場合は次のようにします。

```js
await app.use("x-distance-markers", { spacing: "small", maxMarkers: 300 });
await app.unuse("x-distance-markers");
```

`app.use`は不透明な`{id}`ハンドルを返し、プラグインAPIは返しません。`app.hasPlugin(id)`または`app.listPlugins()`で有効なものを確認します。前提プラグインより先に利用側を削除してください。有効な利用側やプロバイダーのリースが削除を阻止する場合があります。レンダラーの削除はドメインのエントリーを削除しません。アプリケーション全体を破棄するときは`await app.destroy()`を呼びます。

<a id="catalog"></a>

## カタログ

「必須依存先」は正確なハード依存関係です。ダッシュは必須プラグインがないことを示し、外部ライブラリ、入力ハンドラー、UI提供が不要という意味ではありません。

<a id="data-and-presentation"></a>

### データと表示

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| `tilia-gpx-domain` | — | GPXトラック・ルート・ウェイポイント、コマンド、クエリ、選択候補 |
| `tilia-gpx-renderer` | `tilia-gpx-domain` | トラック、ルート、ウェイポイントを地図に描画 |
| `tilia-gpx-input` | `tilia-gpx-domain` | GPX解析、エントリー作成、読み込んだ範囲に地図を合わせる |
| `tilia-gpx-ui` | `tilia-gpx-domain` | GPXのレイヤー行とポップアップ |
| `tilia-photo-domain` | — | 写真のメタデータ、保存した推定位置、プレビューリソース、コマンド |
| `tilia-photo-renderer` | `tilia-photo-domain` | EXIFのGPS座標または保存した推定位置のマーカー |
| `tilia-jpeg-input` | `tilia-photo-domain` | exifrを遅延読み込みしてEXIFを解析するJPEGハンドラー |
| `tilia-photo-ui` | `tilia-photo-domain` | 時刻解釈を編集できる写真行とポップアップの内容 |
| `tilia-map-selection-presenter` | — | 現在の意味上の選択をポップアップと強調表示で示す |

<a id="viewer-controls-and-input"></a>

### ビューア操作と入力

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| `tilia-panel` | — | 操作部品・ツール向けの側面／下部パネルホスト |
| `tilia-toolbar` | — | 提供される地図ボタンと操作部品のホスト |
| `tilia-status` | — | 閉じるボタン付きの独立したステータス表示 |
| `tilia-base-maps-control` | — | 登録済み背景地図のセレクター |
| `tilia-layers` | `tilia-panel`, `tilia-toolbar` | エントリーの表示・削除、Delete all、提供されている形式ごとの行 |
| `tilia-elevation` | `tilia-panel`, `tilia-toolbar`, `tilia-gpx-domain` | 対話的なGPXトラック標高グラフ |
| `tilia-file-import` | `tilia-toolbar` | インストール済みハンドラーを使う複数ファイル選択 |
| `tilia-url-import` | `tilia-toolbar` | タイムアウトとサイズ制限のあるURL入力 |
| `tilia-query-import` | — | 操作部品なしでページのクエリパラメーターのURLを読み込む |
| `tilia-initial-view` | — | 実験機能：`tilia.c` による初期表示と一度だけの現在位置取得 |
| `tilia-settings` | `tilia-panel`, `tilia-toolbar` | 導入済みドメインが提供するアプリケーション設定を表示 |
| `tilia-dropzone` | — | 地図全体のファイルドロップ先 |

<a id="optional-tools-and-base-maps"></a>

### 任意のツールと背景地図

これらは`x-`名前空間を使い、`plugins/`に配置されています。固定ディレクトリ規約で探索されるため、IDで有効にできます。

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| `x-gpx-editor` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | 独立した GPX の下書きでトラック、ルート、ウェイポイントを編集し、新規エントリーとして保存 |
| `x-gpx-export` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | GPX エントリーから選んだ種別のデータを `.gpx` ファイルでダウンロード |
| `x-route-search` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | Phloem の経路をプレビューし、選択した GPX 種別を取り込む |
| `x-milestone` | `tilia-gpx-domain` | 非推奨。後継は `x-distance-markers` |
| [`x-distance-markers`](../plugins/x-distance-markers/README.ja.md) | `tilia-gpx-domain` | 選択したGPXトラックに、表示密度に応じた累積距離ラベルを表示 |
| `x-gsi-base-maps` | — | 地理院地図の標準（`gsi-std`）と淡色（`gsi-pale`）を登録 |
| `x-opentopomap-base-maps` | — | OpenTopoMap（`opentopomap`）を登録 |

<a id="gpx-viewer"></a>

## GPXビューア

次の構成はファイル、URL、クエリ、ドロップ入力と、レイヤー、選択表示、標高に対応します。パネル、ツールバー、GPXドメインは依存先として導入されます。

```js
const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-input", "tilia-gpx-renderer", "tilia-gpx-ui",
    "tilia-map-selection-presenter", "tilia-layers",
    "tilia-elevation", "tilia-status", "tilia-base-maps-control",
    "tilia-file-import", "tilia-url-import", "tilia-query-import",
    "tilia-dropzone", "x-gsi-base-maps", "x-opentopomap-base-maps",
  ],
});
await app.ready;
```

**Open files**、**Load URL**、または地図へのドロップで読み込みます。地図上の対象をクリックすると選択され、対応するポップアップが表示されます。ポップアップを閉じても選択は維持されます。

標高データのあるトラックには**Elevation**を使います。ホバーでグラフのサンプル位置を地図に示し、クリックで点を選択できます。矢印キーで移動し、EnterまたはSpaceで選択します。地図と連動する表示にはGPXレンダラーも必要です。ルートや独立したウェイポイントはトラックの標高グラフではありません。

標高グラフの横軸は、どちらのモードでも同じトラック内のセグメント間の推定距離を含みます。Track mode はこの区間を破線で示します。Segment mode は同じ幅を空白として残し、パネルの合計距離には記録区間だけを含めます。空白上でホバーまたはクリックすると、横方向に最も近い標高のある記録点を選びます。別トラック間には地理的距離を加えません。

組み込みレンダラーでは、GPX エントリーごとに既定のパレットを順に割り当て、同じ GPX のトラックとルートは同じ色で表示します。**Layers** で表示中のトラックやルートの横にある色見本から、その対象だけに一時色を設定できます。色を変更できない状態では色見本は表示専用です。一時色はパネルの開閉や表示切り替えで維持されます。GPX の置換・削除、`setStylePreset()` によるプリセット変更、レンダラーの撤去で解除されます。GPX への書き出しや GPX エディタ の保存コピーには含まれません。

<a id="layers-panel"></a>

### Layers パネル


- **選択** — 写真や GPX の項目は、名称をクリックして選択します。同じ名称をもう一度クリックすると選択が解除されます。名称にフォーカスを合わせて Enter または Space を押しても同じ操作ができます。選択に伴ってポップアップが開き、地図が自動的に移動することがあります。
- **Fit** — 選択を変えずに、対象の位置や範囲に地図を合わせます。座標がない場合は使えません。
- **開閉と表示** — 開閉ボタンでパネル内の子階層や詳細を開閉し、チェックボックスで地図上の表示を切り替えます。親が非表示で子のチェックボックスが薄く表示されていても、子の表示設定は変更できます。
- **削除** — カードの削除ボタンはそのエントリーだけを削除します。**Delete all** は「Remove all layers from the map?」と確認し、承認した場合にだけ全エントリーを削除します。

**GPX** — 内容のある新しいエントリーは展開され、**Waypoints**、**Routes**、**Tracks** の各グループと、子を持つルート・トラックは折りたたまれています。地図上で要素を選択すると、その上位階層が開くことがあります。**Fit** はエントリー、ルート、トラック、セグメントの範囲に地図を合わせます。ウェイポイントとルートポイントにも各行の右端に **Fit** があり、その地点に地図を合わせられます。

**ルートの接続線** — **Routes** 行の右端にある3点のボタンで、その GPX エントリー内の全ルートの接続線をまとめて切り替えます。3点が線でつながっていればオン（既定）、線がなければオフです。グループを折りたたんでいるときや、地図上でエントリーやルートを非表示にしているときも操作できます。番号付きマーカーの表示は、引き続きエントリー、グループ、個別ルートのチェックボックスで決まります。

接続線がオンのときに2点以上のルートを選択すると、線が強調されます。オフにすると、線があった場所でクリックを遮らなくなります。この状態でルートを選択すると、表示中の各ルートポイントのマーカーの背面にリングが付きます。マーカーを個別に選択すると、従来どおり十字マークが付きます。エントリーを選択した場合も、ルートは同じリングで示し、トラックの強調表示は維持します。接続線を切り替えても、選択、ポップアップの開閉状態、地図の位置とズームは変わりません。**Fit** はオン・オフにかかわらず同じ座標を使います。

**Layers** を開き直したり、同じエントリーの文書を置き換えたりしても設定は保たれます。ページを再読み込みすると初期状態に戻ります。編集中にこのボタンで変更できるのは原本の設定だけで、下書きの接続線には影響しません。**Cancel** 後は原本に最新の表示設定が反映されます。**Save Copy** で作成したコピーを含め、新しいエントリーでは接続線がオンになります。GPX データや書き出し内容には影響しません。

**写真** — **Fit** は写真の位置に地図を合わせます。プレビューと撮影日時のどちらもない場合は開閉ボタンがありません。どちらかが初めて利用可能になると詳細が展開されます。写真を選択しても詳細の開閉状態は変わりません。登録後に画像が追加・変更・削除されると、パネルと表示中のポップアップに反映されます。開き直す必要はありません。

**Collapse all** と **Expand all** は、閉じた階層の内側も含め、一括開閉に対応する既存の行に適用されます。その後も個別に開閉できます。同じページを開いている間は、パネルを閉じて再び開いても開閉状態が保たれます。新しいエントリーには初期状態が適用されます。

[ビューアサンプル](../samples/viewer/index.html)は GPX と写真を組み合わせます。**Tracks** を展開してトラック名を選ぶと距離標が表示され、同じ名前をもう一度選ぶと選択が解除されます。[埋め込みギャラリー](../samples/embed/index.html)は独立した複数の地図を示します。

<a id="photos"></a>

## 写真

JPEG入力プラグインはJPEG処理時に、未改変のexifr 7.1.3 lite ESMを`src/photo/exif.js`からの相対パスで`src/photo/vendor/exifr/7.1.3/lite.esm.js`より遅延読み込みします。exifrのimport map設定や外部CDNの許可は不要です。依存物を含む`src/`をTiliaと一緒に配信し、CSPで同一オリジンのスクリプトを許可してください。Leaflet JS/CSSもローカル配信です。[取得元・配信方法](DEPENDENCIES.ja.md)を参照してください。

LeafletのCSSを含め、モジュールスクリプトより前に次のimport mapを置きます。

```html
<link rel="stylesheet" href="./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.css" />
<script type="importmap">
{
  "imports": {
    "leaflet": "./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.js"
  }
}
</script>
```

ファイル選択、レイヤー、ポップアップを持つ写真ビューアの例です。

```js
const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-jpeg-input", "tilia-photo-renderer", "tilia-photo-ui",
    "tilia-file-import", "tilia-layers",
    "tilia-map-selection-presenter",
  ],
});
await app.ready;
// Pass a JPEG File from your picker to app.load(file).
```

EXIFのGPS座標を優先します。GPSのない写真は、インストール済みGPXドメインが提供する対応する時系列から位置を推定できます。`tilia-gpx-input`を追加し、時刻付きGPXを写真より先に読み込んでください。推定のためにGPXレンダラーは必須ではありません。位置が見つからない場合、写真マーカーは表示されません。

推定位置は写真のエントリーに保存されます。その後 GPX を変更・削除しても、写真の位置は自動では変わりません。**Layers** の **Fit** は保存された推定位置を使います。

撮影日時があり、EXIF GPS がない写真では、**Layers** の写真の詳細欄にあるタイムゾーンメニューで、GPX 時系列と照合して位置を推定する際の時刻解釈を補正できます。推定済みの写真でも操作できます。`auto`、`local`、**UTC**、または **Custom offset**（符号と時・分）を選び、固定オフセットは Enter または入力欄からフォーカスを移して確定します。撮影日時には、解釈で決まった UTC オフセットを表示します。`local` は撮影時点のブラウザーのタイムゾーンと夏時間を反映し、`auto` の解釈が未確定ならオフセットを省きます。EXIF GPS がある写真では元の撮影日時だけを表示します。撮影日時がなくプレビューだけがある場合は、詳細欄に `-` を表示します。EXIF GPS がある写真や撮影日時がない写真には、タイムゾーンメニューは表示されません。

関連データや時刻モードの変更、または明示的な再計算で新たな推定を試せます。変更に失敗した場合は確定済み設定と位置を保持します。時刻解釈の変更で地図の表示範囲は変わりません。

JPEGの初期設定は、登録とauto-panより前にJPEGプラグインへ指定します。

```js
pluginOptions: {
  "tilia-jpeg-input": { defaultPhotoTimeMode: "+09:00" },
}
```

標準は`auto`です。不正な既定値はプラグインの初期化時に拒否します。固定オフセットには`+0900`や`Z`も使え、Photoドメインが正規化します。このオプションは今後の読み込みに使い、既存エントリーは変更しません。アプリ全体の既定値setterは追加しません。時刻の意味は[Photoドメイン](API.ja.md#photo-data-commands-and-previews)を参照してください。Embedの2番目の写真では、元の`biwakososui.gpx`と`+09:00`を使います。

新たなGPXを読み込んだ後で再計算を要求するには、次を使います。

```js
const result = await app.load(jpegFile); // A JPEG File supplied by your app.
const view = app.domains.photo.get(result.entry.id);
await app.domains.photo.recomputeDerived(result.entry.id, undefined, {
  expectedRevision: view.revision,
});
```

対応する時系列がない場合は失敗することがあります。単純な埋め込みマーカーには`tilia-jpeg-input`と`tilia-photo-renderer`だけで足ります。写真のポップアップにはUI提供と選択表示を加えてください。

<a id="application-settings"></a>

## アプリケーション設定

Viewer は `tilia-settings` を導入しています。別のアプリに追加するには、`plugins` 配列に `"tilia-settings"` を含めるか、起動後に `await app.use("tilia-settings")` を呼びます。GPX ドメインの導入後、**Settings → GPX track display** を開きます。**Track mode** は同じトラック内のセグメント間を推定接続し、**Segment mode** は記録区間のみを表示します。設定はそのアプリの全 GPX エントリーと、以降に読み込む GPX に適用されます。パネルには GPX API による変更も反映されます。埋め込みではパネルを省略し、[ドメイン API](API.ja.md) から同じ設定を操作できます。

<a id="input-settings"></a>

## 入力設定

`tilia-gpx-input`は`.gpx`の名前または`application/gpx+xml`、`tilia-jpeg-input`は`.jpg`／`.jpeg`の名前または`image/jpeg`を認識します。`app.load`はファイルを導入済みハンドラーに振り分けます。取得したリソースのMIME型が汎用的な場合は、拡張子が役立ちます。これらはURL文字列をファイルとして受け取りません。READMEのようにfetchしてFileに包むか、リモート入力プラグインを使います。

`advisoryLimits` と `hardLimits` は、`tilia-gpx-input` などの依存プラグインより前に列挙した `tilia-gpx-domain` に設定します。標準 GPX Input は、ファイル選択、ドロップ、`app.load`、リモート取込から渡された各ファイルに対し、両設定を参照します。Advisory Limits はルートの件数制限に使い、Hard Limits はファイル読込と XML 解析を防御します。既定値、単位、getter、直接パーサー呼び出しについては [GPX 入力の制限](API.ja.md#gpx-入力の制限)を参照してください。

| プラグイン | オプション | 標準値 | 用途 |
| --- | --- | --- | --- |
| `tilia-url-import`, `tilia-query-import` | `timeoutMs` | `15000` | ミリ秒。正の安全な整数で、上限は`2147483647` |
| `tilia-url-import`, `tilia-query-import` | `maxBytes` | `10485760`（10 MiB） | 正の安全な整数。リモート応答本文の最大サイズ |
| `tilia-query-import` | `parameterName` | `tilia.gpx` → `gpx` | ページのクエリパラメーター名。空でない文字列 |

URL・クエリ取込の transport は、既定 15 秒のタイムアウトと既定 10 MiB の受信制限を GPX の読込・解析制限とは独立して適用します。Content-Length の宣言値と、Fetch が展開して渡すストリームの実測バイト数を確認し、超過時は reader を取り消します。ストリームがない場合は全文取得後に Blob のサイズを確認します。

クエリ読み込みでは、たとえば`?tilia.gpx=https%3A%2F%2Fexample.com%2Ftrack.gpx`を付けてビューアを開きます。例示URLは実在するリソースに置き換えてください。既定では（`parameterName` が null または undefined の場合も）、URL 内の順序にかかわらず `tilia.gpx` があればそれを、なければ互換性のために非推奨の `gpx` を選びます。空でない名前を明示すると、その名前に完全一致するキーだけが対象です。選んだキーの最初の値を使い、空なら読み込みを開始せず、不正な URL ならエラーを報告します。どちらの場合も別の値やキーは試しません。入力ハンドラーが使えるようになってから読み込みを開始します。`app.ready`はこのバックグラウンド読み込みを待ちません。

リモート入力はHTTP/HTTPSだけに対応します。別オリジンのリソースにはCORS許可が必要です。URLとクエリは共通の時間・応答サイズ検証を使いますが、自分の`fetch`やローカル入力には適用されません。バッチのキャンセルやタイムアウトは、確定済みのエントリーを削除しません。

ファイル選択の対応形式は導入済みハンドラーに従います。ファイルとドロップのバッチは順に処理するため、位置推定には対応GPXをJPEGより先に読み込むことが重要です。

<a id="control-placement"></a>

## 操作部品の配置

レイヤー、設定、標高、ファイル、URLの起動ボタンと、ツールバーを使う三つの`x-*`ツールは、`position`、`priority`、`edgePolicy`、`rank`に対応します。ステータスと背景地図セレクターは直接の配置設定に対応しますが、ツールバーの`rank`は使いません。

| オプション | 値／意味 |
| --- | --- |
| `position` | Leafletの配置角：`topleft`, `topright`, `bottomleft`, `bottomright` |
| `priority` | `low`, `normal`, `high` |
| `edgePolicy` | `yield`または`keep`。未指定なら優先度から決定（highはkeep、他はyield） |
| `rank` | ツールバーの並び順の値。標準は`0` |

組み込み起動ボタンの標準は`topleft`、背景地図セレクターは`topright`、ステータスは`bottomleft`です。ファイル入力の優先度は標準でhigh、その他の組み込み起動ボタンはnormalです。ステータス実装の優先度の標準はnormalです。ツールバーホストではなく、提供する各プラグインを設定します。

```js
pluginOptions: {
  "tilia-file-import": { position: "topright", rank: 0 },
  "tilia-layers": { position: "topright", rank: 10 },
  "tilia-status": { position: "bottomleft", priority: "low" },
}
```

これはファクトリーのオプションオブジェクト内の断片です。データ、レンダラー、UI提供、パネル、ツールバー、ドロップのプラグインは、これらの起動ボタン設定を使いません。

<a id="base-maps"></a>

## 背景地図

ファクトリーは標準でOpenStreetMapを提供します。選択UIには`tilia-base-maps-control`、追加の提供元には地理院地図・OpenTopoMapプラグインを使います。登録だけでは現在の地図から切り替わりません。タイルには配信元への接続が必要です。

初期地図は`baseMapOptions`で設定します。独自地図にはURLと適切な帰属表記を持つ完全な定義を渡します。

```js
const app = createDefaultTiliaApp("map", {
  baseMapOptions: {
    center: [35.681236, 139.767125],
    zoom: 10,
    // Default OpenStreetMap definition is retained here.
  },
  plugins: ["tilia-base-maps-control", "x-gsi-base-maps"],
  baseLayerOverrides: {
    "gsi-pale": { visibleInSelector: false },
  },
});
await app.ready;
```

`baseMapOptions`は`mapOptions`、`tileUrl`、`tileOptions`、`baseLayers`、`selectedBaseLayerId`にも対応します。初期選択は地図生成時点で存在する定義を参照する必要があり、プロバイダープラグインの登録は後です。`baseLayerOverrides`は定義IDごとにマージし、`visibleInSelector`などのメタデータや設定を上書きできます。プラグインは保護された`context.baseMaps`で登録・選択します。アプリケーションに`app.baseMaps`はありません。

<a id="gpx-editor-and-gpx-export"></a>

## GPX エディタと GPX 出力

GPXビューアに`x-gpx-editor`または`x-gpx-export`、あるいは両方を追加します。どちらもパネル、ツールバー、GPXドメインを依存先として導入します。入力と描画は別に選びます。

**GPX エディタ** では、任意の GPX エントリーから **Start Edit** で独立した下書きを開けます。開始前に GPX 文書やその地理オブジェクトを通常選択すると、編集元の候補に反映されます。**Create new GPX** は、登録済み GPX がゼロ件でも空の下書きを開きます。**Save Copy** は、新規作成した下書きを `Untitled.gpx` として、既存 GPX からの下書きを元の名前に ` (edited)` を付けて新規登録します。**Cancel** は下書きを破棄し、元データに一時的な表示抑制があれば解放します。元の変更・削除や GPX レンダラーの解除後も下書きは保持されます。アプリケーションまたはエディタの破棄でセッションは終了します。

編集中は原本 GPX の地図表示を一時的に抑止し、原本で非表示の要素を含む下書き全体を描画します。Layers は引き続き登録済みエントリーを管理します。セッション終了後、原本の描画は最新のデータと可視性設定に従って再開します。

初期タブは **Waypoints** です。一覧またはマーカーでウェイポイントを選択し、名前・緯度・経度を一覧で直接編集できます。選択したマーカーはドラッグで移動できます。**Edit** で名前、緯度、経度、標高、日時、説明、シンボルを編集できます。**Add Waypoint** は地図中心付近に追加し、**Delete** は選択中のウェイポイントを削除します。**Tracks** では、下書きトラックのセグメントをクリックすると近くの点を編集できます。

一覧入力は Enter またはフォーカス移動で確定し、Escape で取り消せます。不正な値がある間は別の編集や保存に進めません。詳細ダイアログの OK は全変更を一つの履歴に記録します。日時はブラウザーのローカル時刻を秒単位で入力し、日時を変更しなければ元のミリ秒精度が保持されます。

3つのタブのどれでも下書き全体を表示します。**Routes** では下書きのルートと点を追加・削除し、選択したルートや点の属性を編集できます。点は一覧または地図で選択し、マーカーのドラッグで座標を、**Move Up** と **Move Down** で順序を変更します。新規追加には GPX ドメインの Advisory Limits が適用されます。Save Copy と Cancel は文書全体に適用されます。Undo／Redo はトラック、ウェイポイント、ルートの編集を一つの時系列として扱い、操作時のタブを維持します。

**Tracks** の **Add Track** は、地図の中心付近に 2 点のセグメントを持つトラックを作成します。**Delete Track** は、地図または **Draft track** で選んだトラックを、すべてのセグメント・点ごと削除します。追加と削除は点編集と同じ Undo／Redo 履歴を使います。**Save Copy** は対応済みのメタデータ、ウェイポイント、ルート、トラックをすべて保存します。非表示の要素や、モデルが保持できる空のトラック・セグメント・ルートも含みます。

保持範囲は Tilia の GPX モデルが対応する属性です。任意の XML 拡張や未対応の属性は保持対象外です。書き出しには XML 出力の制約が適用されます。再取込には GPX ドメインで設定した入力制限が適用されます。

`editablePointRadius` の既定値は `100` で、クリックした点の前後にある点数を指定します。非負の整数と `Infinity` に対応します。操作の詳細はプラグインガイドを参照してください。 [GPX エディタ ガイド（英語）](../plugins/x-gpx-editor/README.md)

**GPX export** を開き、**Layer** で GPX エントリーを選び、**Include** で **Waypoints**、**Routes**、**Tracks** のうち出力する種別を選びます。地図で非表示のエントリーも選べます。**Export GPX** を押した時点で登録されている最新のデータが出力されます。編集した下書きを出力するには、先に **Save Copy** で保存し、新しいエントリーを選びます。`creator` は出力 GPX の `creator` 属性を設定し、既定値は `"Tilia"` です。

既定では全種別が選択されています。パネルを閉じて開き直しても、選んだエントリーと種別の選択は保持されます。エントリーを切り替えても種別の選択は引き継がれます。件数が 0 の種別はチェックが付いた状態で無効になり、その種別が選べるようになると以前の選択状態が適用されます。プラグインを再導入すると選択は既定の状態に戻ります。

空の GPX エントリーも出力できます。選べる種別をすべて解除して出力した場合も、対応するメタデータは保持されます。**Export GPX** が無効になるのは、出力対象の GPX エントリーがない場合だけです。出力ファイルは対応するメタデータと選んだ種別の階層を保持し、空のルート、トラック、セグメントも含みます。

出力ファイルでは経度 `+180` を `-180` として記録します。出力に点が 1 つ以上ある場合、ファイルに含まれる全地点の緯度・経度の最小値と最大値を、出力時の座標に基づいて計算し、メタデータの `bounds` に記録します。反子午線をまたぐ場合も同じ計算を使います。出力に点がなければ `bounds` は省略されます。

<a id="route-search"></a>

## 経路検索

`x-route-search`には、別途動作するPhloem互換の`POST /route`サービスが必要です。検索フォームは右側の共通パネルで開きます。`tilia-panel`は依存先として自動的に導入されます。登録したGPXを地図上に表示するには`tilia-gpx-renderer`、ポップアップには`tilia-gpx-ui`と選択表示を含めます。

| オプション | 標準値 | 意味 |
| --- | --- | --- |
| `endpoint` | `"http://127.0.0.1:3000/route"` | 経路リクエストの完全なURL |
| `apiKey` | `""` | リクエストに送る任意のAPIキー |
| `timeoutMs` | `5000` | 正のリクエストタイムアウト（ミリ秒） |
| `locale` | 省略 | Auto 選択時に優先する案内言語 |
| `instructionLanguages` | `[]` | 追加の言語候補を指定する `{ locale, label }` の配列 |
| `defaultProfile` | `"car"` | 初期プロファイル：`car`, `bike`, `foot` |
| `profileOptions` | 3種類すべて | 提供するプロファイルID。不明なIDは除外 |

公開ページではlocalhostの標準値に頼らず、実際のサービスに`endpoint`を設定します。別オリジンにはサーバーのCORS対応が必要です。HTTPSページでは、ブラウザからアクセス可能で、ページのセキュリティポリシーに適合する接続先が必要です。

**Route search** を開き、プロファイル、Start／Goal、任意の Via 点を設定して **Search Routes** を押します。**Instruction language** は案内文の言語を指定します。Auto は設定の `locale`、ブラウザーの優先言語、上流の既定言語の順で決定します。

検索結果は地図上にプレビューし、パネルに距離・所要時間・プロバイダー・警告を表示します。候補が複数なら目的の候補を選び、**Waypoints**、**Routes**、**Tracks** のうち必要な種別を指定して **Import** を押すと、1件の GPX が登録されます。初期選択は Tracks のみです。旧 Phloem でも Tracks と入力地点の Waypoints は登録できます。案内がないときは Routes が利用できない理由を表示します。従来の `importLimit` は廃止しました。

Waypoints の座標には、検索時に入力した Start／Via／Goal を使います。サービスから対応する採用地点が返った場合は、その座標を各ウェイポイントの説明に記録します。Routes には案内地点を、Tracks には経路形状を使います。

パネルを閉じるとプレビューを撤去し、結果と選択は保持します。開き直すと再検索せずに復元します。検索条件を変更すると結果が失効します。**Cancel** は検索や結果を取り消して入力地点を保持し、**Clear Form** は入力地点も消去します。案内言語と GPX 種別の選択はプラグインを取り外すまで保持します。 [Route Search 開発ノート（英語）](../plugins/x-route-search/README.md)

<a id="distance-milestones"></a>

## 距離標

`x-distance-markers` は、選択中の GPX トラックの始点からの累積距離を表示します。トラック、セグメント、トラック点のいずれかを選ぶと距離標が表示され、選択を解除すると消えます。公開オプションは表示密度を指定する `spacing` と、候補数の上限を指定する `maxMarkers` です。詳しくは [距離標プラグインの README](../plugins/x-distance-markers/README.ja.md) を参照してください。

**`x-milestone` は非推奨です。** 旧実装には候補数の厳密な上限がなく、長距離トラックでは大量のマーカーを生成してビューアが応答しなくなることがあります。新規開発では後継の `x-distance-markers` を使用してください。旧実装は当面リポジトリに残します。

<a id="initial-view"></a>

## 初期表示

`tilia-initial-view` は、Tilia 全体の alpha ステータスとは別に、プラグイン固有の位置づけとして experimental（実験的）です。

`plugins` に `"tilia-initial-view"` を追加すると、`tilia.c=lat,lng,zoom`、`tilia.c=lat,lng`、`tilia.c=locate`、`tilia.c=locate,zoom` をページのクエリ文字列から読み取ります。ズームを省略した場合は、位置を変更する時点の地図のズームレベルを維持します。重複パラメーターは最初の値を使い、不正な値は無視します。緯度・経度、CRS の投影緯度上限、`maxBounds`、地図の最小・最大ズームを検証します。小数ズームは Leaflet の `zoomSnap` に従います。

現在位置取得は `locate` 指定時だけ、ブラウザーの Geolocation API で一度だけ実行します（タイムアウト15秒）。通常は HTTPS または localhost と位置情報の許可が必要です。失敗時は表示を維持し、取得中の地図内の入力や地図移動があれば結果を破棄します。プラグインの破棄後はコールバックを無視します。追跡、マーカー、ボタン、URL同期はありません。

通知には既存の `tilia-status` を別途有効にしてください。既存 API は `set(text)` のみなので、取得の開始・完了・中止が他の操作の通知を上書きする場合があります（この実験で許容した制限）。取得中にプラグインだけを削除した場合は通知を更新できず、表示が残る場合があります。

GPX 自動 `fitBounds` は変更しません。位置取得中に自動 fit が始まれば位置結果を破棄しますが、座標指定や位置取得の適用後に GPX が読み込まれれば GPX の範囲が優先されます。初期表示を最終表示として固定する機能ではありません。`tilia.c`（座標指定または `locate`）と、`tilia.gpx` 等の自動表示範囲調整を伴うパラメーターを同時に指定した場合、非同期処理の順序によって最終的な表示位置が変わり得るため、最終表示位置は保証されません。同時指定は禁止せず、GPX 読み込みも拒否しません。

<a id="custom-plugins-and-lifecycle"></a>

## 独自プラグインとライフサイクル

`tilia-`は組み込みID用に予約されています。独自IDには小文字のkebab-caseと、`acme-overlay`や`x-overlay`などのベンダー・実験用接頭辞を使います。

標準配置では`await app.use("x-my-plugin")`でIDから導入します。定義をimportして直接インストールする方法も引き続き使えます。

```js
const { default: plugin } = await import("./plugins/x-my-plugin/loader.js");
await app.use(plugin);
```

このパスは自分で用意するファイルの例です。通常配置の`plugins/<id>/loader.js`はIDだけで導入できます。`await app.use("x-my-plugin")`や起動時のID指定を使い、公式`src/builtins.js`へ登録しないでください。`src/`と`plugins/`の配置は固定で、探索先は設定できません。非標準配置には上記の直接定義か明示アプリカタログを使います。アプリの`builtins`は全体置換で第三者IDも収録できます。

setupはappではなく、保護されたPluginContextを受け取ります。サービス、ドメイン、レンダラー、UI提供、背景地図は型付きの操作機能で登録します。リスナー、レイヤー、コントロール、プレビュー、スタイル、非同期の作用はcontextのScopeとリソースハンドルで所有してください。setupが返すのは`undefined`、後処理関数、`{dispose}`だけで、サービスAPIではありません。setupや後処理からアプリケーションのインストール・削除・破棄を呼ばないでください。

不可分なインストール、失敗時の巻き戻し、削除制約、後処理は[プラグイン開発](PLUGIN-OPERATIONS.ja.md)を参照してください。アプリケーション破棄は終端操作です。繰り返し呼び出しは失敗を含む同じ完了を保ち、成功後は残ったコンテナーに新しいアプリケーションを作れます。プラグインは通常のページコードとして実行され、サンドボックスではありません。
