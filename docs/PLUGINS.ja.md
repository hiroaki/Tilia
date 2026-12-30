[English](PLUGINS.md)

<a id="tilia-plugin-guide"></a>

# Tiliaプラグインガイド

Tilia には、地図アプリケーションに必要な機能を組み合わせて使えるプラグインが用意されています。組み込みプラグインが 21 種類、`plugins/` に同梱されているオプションプラグインが 9 種類（うち 1 種類は非推奨）あります。必要な機能だけを選んで有効にできます。このガイドでは組み込みプラグインの使い方と共通の設定方法を紹介します。

ファイルを扱うアプリケーションを作るには、まず [GPX ビューア](#gpx-viewer) や [写真ビューア](#photos) の構成例を参考にしてください。[カタログ](#catalog) には、利用できるすべてのプラグインとその依存関係をまとめています。[オプションプラグインの一覧](#optional-plugins) からは、それぞれの詳しいガイドを参照できます。

組み込みプラグインの ID と依存関係は [カタログの定義](../src/builtins.js) に、オプションプラグインの定義はそれぞれの `plugins/<id>/loader.js` にあります。あるプラグインを有効にすると、その動作に必須のプラグインは先に自動で導入されます。同じ機能グループに属するものがすべて有効になるわけではありません。

<a id="choosing-plugins"></a>

## プラグインを選ぶ

扱うデータの種類に応じて、必要な機能を組み合わせます。

| 機能 | GPX | 写真 | 用途 |
| --- | --- | --- | --- |
| ドメイン | `tilia-gpx-domain` | `tilia-photo-domain` | データエントリーを管理し、参照・更新のための API を提供 |
| レンダラー | `tilia-gpx-renderer` | `tilia-photo-renderer` | エントリーを地図に表示 |
| 入力 | `tilia-gpx-input` | `tilia-jpeg-input` | ファイルを読み込んでエントリーを作成 |
| UI 提供 | `tilia-gpx-ui` | `tilia-photo-ui` | データ形式ごとにレイヤー一覧とポップアップの表示内容を追加。写真の一覧には撮影時刻の解釈を変更する操作も追加 |

入力、レンダラー、UI 提供の各プラグインには、対応するドメインが必要です。これらを有効にすれば、ドメインも自動で導入されます。ドメインだけではファイルの解析や地図の描画は行いません。レイヤー一覧を表示するには `tilia-layers`、選択時のポップアップと強調表示には `tilia-map-selection-presenter` が必要です。これらの UI ホストを有効にしても、データ形式ごとの UI 提供プラグインは自動では導入されません。

ファイル選択、URL、クエリパラメーター、ドラッグ＆ドロップのプラグインは、ファイルを読み込むための入口を提供します。GPX や JPEG の解析は、登録済みの入力ハンドラーに任せます。ドメインとレンダラーが導入済みでも、ファイルからデータを読み込むには対応する入力プラグインが必要です。

<a id="installation-and-configuration"></a>

## インストールと設定

[README の基本的な使い方](../README.ja.md#basic-usage) に従って Leaflet などの読み込みを設定し、`src/index.js` から関数をインポートします。以下の例では、表示領域のサイズを指定した `map` 要素が用意されているものとします。ページの配置に合わせてインポートパスを調整してください。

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

`plugins` を省略すると、プラグインは有効になりません。カタログに登録されているだけでは、そのプラグインの実装は読み込まれません。`plugins` の各項目には ID のほか、`[idOrDefinition, options]` や `{ plugin: idOrDefinition, options }` も指定できます。ID を文字列で指定した場合は `pluginOptions[id]` の設定を使います。配列またはオブジェクト形式では、それぞれの `options` を使い、`pluginOptions` の設定とはマージしません。

アプリケーションの起動後にプラグインを追加・削除することもできます。

```js
await app.use("tilia-status", { position: "bottomleft" });
await app.unuse("tilia-status");
```

`app.use` の戻り値はプラグインを識別するための `{id}` ハンドルであり、プラグイン自身の API ではありません。有効になっているプラグインは `app.hasPlugin(id)` または `app.listPlugins()` で確認できます。削除する場合は、依存している側のプラグインから先に削除してください。まだ他のプラグインから利用されている場合や、プロバイダーへのリースが残っている場合は削除できません。レンダラーを削除しても、ドメインに登録されたデータは残ります。アプリケーション全体を破棄するには `await app.destroy()` を呼び出します。

<a id="catalog"></a>

## カタログ

「必須依存先」は、そのプラグインを利用するために必ず必要となるプラグインです。`—` は必須依存先がないことを示します。外部ライブラリや入力ハンドラー、UI 提供プラグインなどが不要という意味ではありません。

<a id="data-and-presentation"></a>

### データと表示

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| `tilia-gpx-domain` | — | GPX のトラック・ルート・ウェイポイントを管理。参照・更新・選択候補を提供 |
| `tilia-gpx-renderer` | `tilia-gpx-domain` | トラック、ルート、ウェイポイントを地図に描画し、[地点記号](#gpx-symbols)を表示 |
| `tilia-gpx-input` | `tilia-gpx-domain` | GPX を解析してエントリーを作成し、読み込んだ範囲に地図を合わせる |
| `tilia-gpx-ui` | `tilia-gpx-domain` | GPX のレイヤー行とポップアップ（ウェイポイント・ルートポイントの記号を含む） |
| `tilia-photo-domain` | — | 写真のメタデータ、推定した位置、プレビューを管理し、更新 API を提供 |
| `tilia-photo-renderer` | `tilia-photo-domain` | EXIF の GPS 座標または保存済みの推定位置にマーカーを表示 |
| `tilia-jpeg-input` | `tilia-photo-domain` | exifr を使って JPEG の EXIF を解析（必要なときにライブラリを読み込む） |
| `tilia-photo-ui` | `tilia-photo-domain` | 写真のレイヤー一覧とポップアップを提供。撮影時刻の解釈を変更する操作も追加 |
| `tilia-map-selection-presenter` | — | 選択中の対象をポップアップと強調表示で示す |

<a id="viewer-controls-and-input"></a>

### ビューア操作と入力

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| `tilia-panel` | — | 地図の側面・下部に各プラグインの操作画面を配置するためのパネル |
| `tilia-toolbar` | — | 各プラグインのボタンやコントロールを配置するツールバー |
| `tilia-status` | — | 閉じるボタン付きのステータス表示 |
| `tilia-base-maps-control` | — | 登録済みの背景地図を選ぶコントロール |
| `tilia-layers` | `tilia-panel`, `tilia-toolbar` | エントリーの表示・非表示や削除、全件削除。UI 提供プラグインがあればデータ形式ごとの一覧も表示 |
| `tilia-elevation` | `tilia-panel`, `tilia-toolbar`, `tilia-gpx-domain` | 地図と連動する GPX トラックの標高グラフ |
| `tilia-file-import` | `tilia-toolbar` | 登録済みの入力ハンドラーを使う複数ファイル選択 |
| `tilia-url-import` | `tilia-toolbar` | URL からの読み込み（タイムアウト・サイズ制限付き） |
| `tilia-query-import` | — | 操作ボタンを追加せず、ページのクエリパラメーターで指定された URL から読み込み |
| `tilia-initial-view` | — | 実験機能：`tilia.c` による初期表示と一度だけの現在位置取得 |
| `tilia-settings` | `tilia-panel`, `tilia-toolbar` | 導入済みのドメインが提供する設定項目を表示 |
| `tilia-dropzone` | — | 地図全体をファイルのドロップ先にする |

<a id="optional-tools-and-base-maps"></a>
<a id="optional-plugins"></a>

<a id="任意のツールと背景地図"></a>

### オプションプラグイン

`plugins/` に配置された `x-` で始まるプラグインは、ID を指定して有効にできます。各プラグインの導入方法、設定、使い方については、以下のプラグイン名をクリックしてください。

| ID | 必須依存先 | 動作 |
| --- | --- | --- |
| [`x-gpx-editor`](../plugins/x-gpx-editor/README.ja.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | <a id="gpx-editor-and-gpx-export"></a>GPX のトラック・ルート・ウェイポイントを下書きで編集し、別のエントリーとして保存 |
| [`x-gpx-export`](../plugins/x-gpx-export/README.ja.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | GPX エントリーから必要なデータ種別を `.gpx` ファイルで出力。編集後に保存したエントリーも出力可能 |
| [`x-route-search`](../plugins/x-route-search/README.ja.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | <a id="route-search"></a>Phloem 互換サービスで検索した経路をプレビューし、選択した GPX データ種別を取り込む |
| [`x-distance-markers`](../plugins/x-distance-markers/README.ja.md) | `tilia-gpx-domain` | <a id="distance-milestones"></a>選択した GPX トラックの累積距離を、地図の表示密度に応じて表示 |
| [`x-street-view`](../plugins/x-street-view/README.ja.md) | — | <a id="street-view"></a>地図で選んだ地点を Google ストリートビューで開く |
| [`x-live-transit`](../plugins/x-live-transit/README.md) | `tilia-panel`, `tilia-toolbar` | <a id="live-transit"></a>GTFS を使ってバスの経路・停留所を探し、対応する配信元では車両位置も表示。GPX プラグインは不要 |
| [`x-milestone`](../plugins/x-milestone/README.ja.md) | `tilia-gpx-domain` | 非推奨。代わりに [`x-distance-markers`](../plugins/x-distance-markers/README.ja.md) を使用 |
| [`x-gsi-base-maps`](../plugins/x-gsi-base-maps/README.ja.md) | — | 地理院地図の標準（`gsi-std`）と淡色（`gsi-pale`）を登録 |
| [`x-opentopomap-base-maps`](../plugins/x-opentopomap-base-maps/README.ja.md) | — | OpenTopoMap（`opentopomap`）を登録 |

<a id="gpx-viewer"></a>

## GPXビューア

次の例は、ファイル選択、URL、クエリパラメーター、ドラッグ＆ドロップからの読み込みに対応する GPX ビューアの構成です。レイヤー一覧、選択時の強調表示やポップアップ、標高グラフも利用できます。パネル、ツールバー、GPX ドメインは必須依存先として自動で導入されます。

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

**Open files**、**Load URL**、または地図へのドラッグ＆ドロップで GPX を読み込みます。地図上の対象をクリックすると選択され、対応するポップアップが表示されます。ポップアップを閉じても選択は解除されません。

標高データのあるトラックには **Elevation** の標高グラフを利用できます。グラフにマウスポインターを合わせると、その位置が地図にも表示されます。クリックで点を選択でき、キーボードでは矢印キーで移動して Enter または Space で選択できます。地図との連動には GPX レンダラーも必要です。ルートや単独のウェイポイントは標高グラフの対象外です。

標高グラフの横軸には、どちらの表示モードでも、同じトラック内のセグメント間の推定距離を含みます。**Track mode** ではその区間を破線で、**Segment mode** では同じ幅の空白で示します。Segment mode のパネルに表示される合計距離には記録区間だけを含みます。空白にマウスポインターを合わせたりクリックしたりした場合は、横方向に最も近い、標高のある記録点を選びます。別のトラックとの間の距離は含めません。

組み込みレンダラーは、GPX エントリーごとに既定のパレットから順に色を割り当てます。同じエントリー内のトラックとルートには同じ色を使います。**Layers** で表示中のトラックやルートの横にある色見本から、個別に一時的な色を設定できます。色を変更できないときは色見本を表示するだけです。一時的な色はパネルを閉じたり表示を切り替えたりしても維持されます。GPX の置き換えや削除、`setStylePreset()` によるプリセットの変更、レンダラーの削除で解除されます。GPX ファイルへの書き出しには含まれません。

<a id="layers-panel"></a>

### Layers パネル

- **選択** — 写真や GPX の項目は、名称をクリックして選択します。同じ名称をもう一度クリックすると選択が解除されます。名称にフォーカスを合わせて Enter または Space を押しても同じ操作ができます。選択に伴ってポップアップが開き、地図が自動的に移動することがあります。
- **Fit** — 選択を変えずに、対象の位置や範囲に地図を合わせます。座標がない場合は使えません。
- **開閉と表示** — 開閉ボタンでパネル内の子階層や詳細を開閉し、チェックボックスで地図上の表示を切り替えます。親が非表示で子のチェックボックスが薄く表示されていても、子の表示設定は変更できます。
- **削除** — カードの削除ボタンはそのエントリーだけを削除します。**Delete all** は「Remove all layers from the map?」と確認し、承認した場合にだけ全エントリーを削除します。

**GPX** — 新しいエントリーにデータがある場合は、エントリーが展開された状態で表示されます。**Waypoints**、**Routes**、**Tracks** の各グループや、子要素を持つルート・トラックは折りたたまれています。地図上の要素を選択すると、その上位階層が開くことがあります。**Fit** はエントリー、ルート、トラック、セグメントの範囲に地図を合わせます。ウェイポイントやルートポイントでは各行の右端の **Fit** でその地点に地図を合わせられます。

**ルートの接続線** — **Routes** 行の右端にある3点のボタンで、その GPX エントリー内の全ルートの接続線をまとめて切り替えます。3点が線でつながっていればオン（既定）、線がなければオフです。グループを折りたたんでいるときや、地図上でエントリーやルートを非表示にしているときも操作できます。番号付きマーカーの表示は、引き続きエントリー、グループ、個別ルートのチェックボックスで決まります。

接続線がオンの場合、2 点以上の地点を持つルートを選択すると、その線が強調表示されます。オフの場合は線があった場所のクリックを妨げず、ルートを選択すると表示中の各ルートポイントの背面にリングが付きます。個別のマーカーを選択した場合は十字マークが付きます。エントリー全体を選択した場合もルートは同じリングで示し、トラックの強調表示は変わりません。接続線を切り替えても、選択対象、ポップアップの開閉状態、地図の位置とズームは変わりません。**Fit** も同じ座標を使います。

**Layers** を開き直したり、同じエントリーの文書を置き換えたりしても設定は保たれます。ページを再読み込みすると初期状態に戻ります。新しいエントリーでは接続線がオンになります。編集中の下書きとの関係は [GPX エディタのガイド](../plugins/x-gpx-editor/README.ja.md#saving-or-cancelling)を参照してください。GPX データや書き出し内容には影響しません。

**写真** — **Fit** は写真の位置に地図を合わせます。プレビューも撮影日時もないときは、詳細の開閉ボタンは表示されません。どちらかが初めて利用できるようになると詳細が自動で展開されます。写真を選択しても詳細の開閉状態は変わりません。登録後に画像が追加・変更・削除されると、パネルと表示中のポップアップに反映されるため、開き直す必要はありません。

**Collapse all** と **Expand all** は、一括操作に対応するすべての既存の行に適用されます。折りたたまれている行の内側も対象です。その後は個別に開閉できます。ページを開いている間は、パネルを閉じて再び開いても開閉状態が保たれます。新しいエントリーには初期状態が適用されます。

[ビューアサンプル](../samples/viewer/index.html)は GPX と写真、オプションの[距離標](../plugins/x-distance-markers/README.ja.md)および[ストリートビュー](../plugins/x-street-view/README.ja.md)を組み合わせています。[埋め込みギャラリー](../samples/embed/index.html)は独立した複数の地図を示します。

<a id="gpx-symbols"></a>

### GPX 地点記号

Tilia は GPSBabel の Garmin Icons の名称表に基づき、310 種類の標準記号を用意しています。図柄は Tilia 独自のもので、別のプラグインや画像のダウンロードは不要です。施設、野外活動、交通など、さまざまな用途の地点を表せます。名称の互換性を意図したもので、Garmin 実機での表示は未検証です。

- `tilia-gpx-renderer` は、GPX の `<sym>` 要素に応じた記号を、ウェイポイントのピンとルートポイントの番号付き立て札に表示します。`tilia-gpx-ui` と対応する UI ホストを有効にすると、**Layers** の一覧や地点のポップアップにも同じ図柄が表示されます。トラックポイントのポップアップでは記号を文字列として表示します。
- 記号が未設定、または標準にない名称の場合は、表示用の既定の旗を使用します。元の GPX の値は置き換えません。

ウェイポイント・ルートポイントの記号編集には GPX エディタを追加できます。操作手順は[GPX エディタの記号編集](../plugins/x-gpx-editor/README.ja.md#editing-waypoint-and-route-point-symbols)を参照してください。

独自の図柄を使いたい場合は、公開サービスキー `gpxSymbolSetKey` を利用して、標準記号の図柄を差し替えるサービスをプラグインから登録できます。GPX の値は変わりません。提供していない図柄や不正な図柄は標準のものに戻ります。この仕組みで選択可能な記号の名称を追加することはできません。定義方法・記号一覧・実装例は [GPX 記号セット v1](PLUGIN-OPERATIONS.ja.md#gpx-symbol-set)、英語名と日本語での用途は [付録](GPX-SYMBOLS.ja.md) を参照してください。

<a id="photos"></a>

## 写真

JPEG 入力プラグインは、JPEG の解析時に、同梱されている未改変の exifr 7.1.3 lite ESM を読み込みます。`src/photo/exif.js` を基準に、`src/photo/vendor/exifr/7.1.3/lite.esm.js` の相対パスで読み込むため、exifr の import map を追加したり外部 CDN を許可したりする必要はありません。Tilia を配信する際は、依存ライブラリを含む `src/` 全体を配置し、CSP で同一オリジンのスクリプトを許可してください。Leaflet の JS/CSS もローカルから配信します。[依存ライブラリの取得元と配信方法](DEPENDENCIES.ja.md) を参照してください。

Leaflet の CSS を読み込み、モジュールスクリプトより前に次の import map を配置します。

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

写真の位置には EXIF の GPS 座標を優先して使います。GPS 座標がない写真は、導入済みの GPX ドメインが持つ対応する時系列データから位置を推定できます。この機能を利用するには `tilia-gpx-input` を追加し、時刻情報を含む GPX を写真より先に読み込んでください。推定のために GPX レンダラーを有効にする必要はありません。位置が見つからなければ、写真のマーカーは表示されません。

推定位置は写真のエントリーに保存されます。その後 GPX を変更・削除しても、写真の位置は自動では変わりません。**Layers** の **Fit** は保存された推定位置を使います。

GPS 座標がなく撮影日時が記録されている写真では、**Layers** の詳細欄にあるタイムゾーンメニューで、GPX の時系列と照合するときの撮影時刻の解釈を変更できます。位置を推定済みの写真でも変更できます。`auto`、`local`、**UTC**、または **Custom offset**（符号と時・分）から選びます。固定オフセットは Enter を押すか入力欄からフォーカスを外して確定します。撮影日時には、解釈の結果として決まった UTC オフセットを表示します。`local` では撮影時点のブラウザーのタイムゾーンと夏時間を考慮し、`auto` で解釈が確定していない場合はオフセットを表示しません。EXIF GPS がある写真では元の撮影日時だけを表示します。撮影日時がなくプレビューだけがある場合は、詳細欄に `-` を表示します。EXIF GPS がある写真や撮影日時がない写真では、タイムゾーンメニューは表示されません。

関連するデータや時刻の解釈モードが変わったとき、または再計算を明示的に要求したときに、位置の推定をやり直せます。変更に失敗しても、確定済みの設定と位置は保持されます。時刻の解釈を変えても地図の表示範囲は変わりません。

写真の時刻をどのように解釈するかの初期設定は、写真の登録と地図の自動移動が行われる前に JPEG 入力プラグインに指定します。

```js
pluginOptions: {
  "tilia-jpeg-input": { defaultPhotoTimeMode: "+09:00" },
}
```

既定値は `auto` です。指定した値が無効な場合は、プラグインの初期化時にエラーになります。固定オフセットは `+0900` や `Z` でも指定でき、Photo ドメインが正規化します。この設定は以降に読み込む写真に適用され、登録済みの写真は変更しません。アプリケーション全体の既定値を変更する setter はありません。時刻の扱いについては [Photo ドメイン](API.ja.md#photo-data-commands-and-previews) を参照してください。埋め込みサンプルの 2 番目の写真では、元の `biwakososui.gpx` と `+09:00` を使っています。

新たなGPXを読み込んだ後で再計算を要求するには、次を使います。

```js
const result = await app.load(jpegFile); // A JPEG File supplied by your app.
const view = app.domains.photo.get(result.entry.id);
await app.domains.photo.recomputeDerived(result.entry.id, undefined, {
  expectedRevision: view.revision,
});
```

照合できる時系列がない場合は、再計算に失敗することがあります。写真のマーカーを表示するだけの埋め込み例なら `tilia-jpeg-input` と `tilia-photo-renderer` で十分です。ポップアップも表示する場合は、UI 提供と選択表示のプラグインを追加してください。

<a id="application-settings"></a>

## アプリケーション設定

ビューアサンプルでは `tilia-settings` を有効にしています。別のアプリケーションで利用するには、`plugins` 配列に `"tilia-settings"` を加えるか、起動後に `await app.use("tilia-settings")` を呼び出します。GPX ドメインの導入後に **Settings → GPX track display** を開くと、トラックの表示モードを選べます。**Track mode** は同じトラックのセグメント間を推定接続し、**Segment mode** は記録された区間だけを表示します。この設定はアプリケーション内のすべての GPX エントリーと、以降に読み込む GPX に適用されます。GPX API で変更した場合もパネルに反映されます。地図を埋め込む用途ではパネルを省略し、[ドメイン API](API.ja.md) から同じ設定を変更できます。

<a id="input-settings"></a>

## 入力設定

`tilia-gpx-input` はファイル名の `.gpx` 拡張子または MIME 型の `application/gpx+xml`、`tilia-jpeg-input` は `.jpg`・`.jpeg` または `image/jpeg` を認識します。`app.load` はファイルを対応する登録済みハンドラーに渡します。取得先が一般的な MIME 型しか設定していない場合は、拡張子で形式を判断できます。URL 文字列をファイルの代わりに直接渡すことはできません。[埋め込みサンプル](../samples/embed/index.html) のように取得して `File` に変換するか、URL からの読み込みに対応するプラグインを使います。

`advisoryLimits` と `hardLimits` は、`tilia-gpx-input` などの依存するプラグインより前に列挙した `tilia-gpx-domain` に設定します。GPX 入力プラグインは、ファイル選択、ドロップ、`app.load`、リモート入力から受け取ったファイルごとに両方の設定を参照します。Advisory Limits はルートの件数を制限し、Hard Limits はファイル読み込みと XML 解析の負荷を制限します。既定値、単位、設定取得 API、パーサーを直接呼び出す方法については [GPX 入力の制限](API.ja.md#gpx-入力の制限) を参照してください。

| プラグイン | オプション | 標準値 | 用途 |
| --- | --- | --- | --- |
| `tilia-url-import`, `tilia-query-import` | `timeoutMs` | `15000` | ミリ秒。正の安全な整数で、上限は`2147483647` |
| `tilia-url-import`, `tilia-query-import` | `maxBytes` | `10485760`（10 MiB） | 正の安全な整数。リモート応答本文の最大サイズ |
| `tilia-query-import` | `parameterName` | `tilia.gpx` → `gpx` | ページのクエリパラメーター名。空でない文字列 |

URL やクエリパラメーターからの読み込みには、GPX 自体の読み込み・解析制限とは別に、既定で 15 秒のタイムアウトと 10 MiB の受信サイズ制限が適用されます。Content-Length で通知されたサイズと、Fetch が展開して渡すストリームの実際のバイト数を確認し、制限を超えると reader をキャンセルします。ストリームを利用できないときは全データを取得した後に Blob のサイズを確認します。

クエリパラメーターから読み込む例として、ビューアの URL に `?tilia.gpx=https%3A%2F%2Fexample.com%2Ftrack.gpx` を追加できます。例示 URL は実在するファイルの URL に置き換えてください。既定の動作では（`parameterName` が `null` または `undefined` の場合も）、URL 内の順序にかかわらず `tilia.gpx` を優先し、存在しなければ互換性のために非推奨の `gpx` を使います。空でないパラメーター名を指定した場合は、完全に同じ名前だけが対象です。選ばれたパラメーターの最初の値が空の場合は読み込まず、URL が不正な場合はエラーを通知します。どちらの場合も他の値やパラメーターを代わりに試すことはありません。入力ハンドラーの準備ができてから読み込みを開始します。`app.ready` はこのバックグラウンド読み込みの完了を待ちません。

リモートファイルの読み込みには HTTP/HTTPS のみ対応しています。別オリジンから取得するには配信元の CORS 許可が必要です。URL とクエリパラメーターからの入力には同じ時間・受信サイズ制限が適用されますが、アプリケーション独自の `fetch` やローカルファイルの入力には適用されません。一括読み込みをキャンセルしたりタイムアウトしたりしても、登録済みのエントリーは削除されません。

ファイル選択で扱える形式は、導入した入力ハンドラーによって決まります。複数ファイルの選択やドロップは順に処理されるため、写真の位置を推定したい場合は対応する GPX を JPEG より先に読み込んでください。

<a id="control-placement"></a>

## 操作部品の配置

レイヤー、設定、標高、ファイル選択、URL 入力のボタン、および `x-gpx-editor`、`x-gpx-export`、`x-route-search` のボタンは、`position`、`priority`、`edgePolicy`、`rank` で配置を調整できます。ステータス表示と背景地図セレクターは直接配置を指定でき、ツールバーの `rank` は使いません。その他のオプションプラグインの設定は各 README を参照してください。

| オプション | 値／意味 |
| --- | --- |
| `position` | Leafletの配置角：`topleft`, `topright`, `bottomleft`, `bottomright` |
| `priority` | `low`, `normal`, `high` |
| `edgePolicy` | `yield`または`keep`。未指定なら優先度から決定（highはkeep、他はyield） |
| `rank` | ツールバーの並び順の値。標準は`0` |

組み込みプラグインのボタンは既定で `topleft`、背景地図セレクターは `topright`、ステータス表示は `bottomleft` に配置されます。ファイル入力の優先度は `high`、その他の組み込みプラグインのボタンとステータス表示の優先度は `normal` です。配置や優先度はツールバー自体ではなく、各ボタンを提供するプラグインに指定します。

```js
pluginOptions: {
  "tilia-file-import": { position: "topright", rank: 0 },
  "tilia-layers": { position: "topright", rank: 10 },
  "tilia-status": { position: "bottomleft", priority: "low" },
}
```

この例は `createDefaultTiliaApp` に渡すオプションの一部です。データドメイン、レンダラー、UI 提供、パネル、ツールバー、ドロップのプラグインには、これらのボタン配置オプションはありません。

<a id="base-maps"></a>

## 背景地図

`createDefaultTiliaApp` は既定の背景地図として OpenStreetMap を提供します。背景地図を選べるようにするには `tilia-base-maps-control` を有効にします。さらに地理院地図や OpenTopoMap の提供プラグインを追加できます。提供元を登録しただけでは表示中の地図は切り替わりません。タイル画像を表示するには各配信元への接続が必要です。

初期表示の背景地図は `baseMapOptions` で設定します。独自の背景地図を使う場合は、URL と適切な帰属表記を含む完全な定義を指定します。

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

`baseMapOptions` には `mapOptions`、`tileUrl`、`tileOptions`、`baseLayers`、`selectedBaseLayerId` も指定できます。初期表示の地図は、アプリケーションが地図を生成する時点で利用可能な定義から選ぶ必要があります。プラグインによる背景地図の登録はその後に行われます。`baseLayerOverrides` は定義 ID ごとに設定をマージし、`visibleInSelector` などのメタデータやオプションを上書きできます。プラグインが地図を登録・選択する際は、保護された操作機能 `context.baseMaps` を使います。

<a id="initial-view"></a>

## 初期表示

`tilia-initial-view` は、Tilia 全体のアルファ版という位置付けとは別に、このプラグイン自体も実験的な機能です。

`plugins` に `"tilia-initial-view"` を追加すると、ページのクエリパラメーターに指定された `tilia.c=lat,lng,zoom`、`tilia.c=lat,lng`、`tilia.c=locate`、`tilia.c=locate,zoom` に従って地図の初期表示を設定します。ズームを省略すると、位置の変更時点のズームレベルを維持します。パラメーターが重複する場合は最初の値を使い、不正な値は無視します。指定値は緯度・経度の有効範囲、CRS の投影緯度上限、`maxBounds`、地図の最小・最大ズームに照らして検証します。小数のズーム値は Leaflet の `zoomSnap` に従います。

現在位置を取得するのは `locate` 指定時だけです。ブラウザーの Geolocation API を使って一度だけ取得を試みます（タイムアウト 15 秒）。通常は HTTPS または localhost と、位置情報の取得許可が必要です。取得に失敗した場合は現在の地図表示を維持します。取得中にユーザーが地図を操作したり、ほかの処理で地図が移動したりした場合は、取得結果を適用しません。プラグインの終了後に結果が届いた場合も無視します。この機能には位置追跡、マーカー、操作ボタン、URL の同期は含まれません。

位置取得の状況を表示するには `tilia-status` も有効にしてください。ステータス表示の公開 API は `set(text)` のみのため、取得の開始・完了・中止の通知が他の処理の通知を上書きする場合があります。取得中に初期表示プラグインだけを削除すると、通知を更新できず、表示され続ける場合があります。

GPX 読み込み時の自動 `fitBounds` は従来どおり動作します。位置取得中に GPX の自動表示調整が始まった場合は、取得した現在位置を適用しません。また、指定した座標や取得した現在位置を表示した後に GPX を読み込むと、GPX の範囲が表示されることがあります。`tilia.c`（座標指定または `locate`）と、`tilia.gpx` など表示範囲を自動調整するパラメーターは同時に指定できますが、非同期処理の順序により最終的な表示範囲は変わります。

<a id="custom-plugins-and-lifecycle"></a>

## 独自プラグインとライフサイクル

`tilia-` で始まる ID は組み込みプラグイン用に予約されています。独自プラグインの ID は小文字をハイフンでつなぐ形式（kebab-case）とし、`acme-overlay` や `x-overlay` のようなベンダー名または実験用の接頭辞を使ってください。

標準のディレクトリ構成では `await app.use("x-my-plugin")` のように ID を指定して導入できます。プラグインの定義を直接インポートして導入することもできます。

```js
const { default: plugin } = await import("./plugins/x-my-plugin/loader.js");
await app.use(plugin);
```

この例のパスは、自分で用意するプラグインファイルの場所です。`plugins/<id>/loader.js` に配置すれば、`await app.use("x-my-plugin")` や起動時の ID 指定だけで導入できます。第三者のプラグインは `src/builtins.js` に追加しないでください。`src/` と `plugins/` は決められた相対位置に配置し、探索先を変更することはできません。異なる配置を使う場合は、定義を直接渡すか、アプリケーション独自のカタログを明示します。アプリケーションの `builtins` オプションはカタログ全体を置き換えるもので、第三者のプラグイン ID も登録できます。

`setup` が受け取るのはアプリケーション本体ではなく、利用できる操作が制限された `PluginContext` です。サービス、ドメイン、レンダラー、UI 提供、背景地図は、それぞれ対応する型付きの操作機能から登録してください。リスナー、レイヤー、コントロール、プレビュー、スタイル、非同期処理はコンテキストの `Scope` とリソースハンドルで管理します。`setup` の戻り値として使えるのは `undefined`、後処理関数、`{dispose}` だけで、サービス API は返せません。`setup` や後処理からアプリケーションのインストール・削除・破棄操作を呼び出さないでください。

インストールの原子性、エラー時のロールバック、削除時の制約や後処理については [プラグイン開発](PLUGIN-OPERATIONS.ja.md) を参照してください。アプリケーションを破棄すると、そのインスタンスは再利用できません。破棄を繰り返し呼び出した場合も、失敗を含めて最初の処理と同じ完了結果になります。正常に破棄できた後は、同じコンテナーに新しいアプリケーションを作成できます。プラグインは通常のページ内の JavaScript として動作し、サンドボックスでは隔離されません。
