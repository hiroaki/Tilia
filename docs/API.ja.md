[English](API.md)

<a id="tilia-api-reference"></a>

# Tilia APIリファレンス

このリファレンスは`src/index.js`から公開するアプリケーションAPIを説明します。ブラウザの依存関係と完全な埋め込み例は[README](../README.ja.md)、機能の選択は[Tiliaプラグインガイド](PLUGINS.ja.md)、独自プラグインの実装は[Tiliaプラグインの開発](PLUGIN-OPERATIONS.ja.md)を参照してください。

Tiliaは初期アルファ版であり、APIは変更される可能性があります。エントリーとドメインデータは不変のスナップショットです。地図レイヤーはそのデータを表示するもので、データ操作の成功は非同期の描画完了を意味しません。

<a id="construction-and-ownership"></a>

## 生成と所有権

<a id="create-an-application"></a>

### アプリケーションを生成する

`createDefaultTiliaApp(container, options = {})`は直ちにアプリケーションを返します。`container`は既存のDOM要素またはそのIDです。[README](../README.ja.md#basic-usage)に従い、サイズ、LeafletのCSS、import mapを設定してください。

```js
import { createDefaultTiliaApp } from "../src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer"],
  baseMapOptions: { center: [35.68, 139.76], zoom: 12 },
});
await app.ready;
```

importパスはホストページがリポジトリのルートより一階層下にある場合の例です。配置場所に合わせて調整してください。各アプリケーションは異なるLeaflet Mapを生成し、所有します。`options.map`を渡すと、値が`undefined`でも`TypeError`になります。外部Mapの注入には対応していません。

| オプション | 意味 |
| --- | --- |
| `plugins` | 起動時にインストールするプラグイン。標準は空リスト |
| `pluginOptions` | `plugins`の文字列指定に適用する、IDごとのオプション |
| `builtins` | アプリの遅延メタデータカタログ。標準は公式`tilia-*`のみ。指定時は全体置換で、第三者IDも指定可能 |
| `baseMapOptions` | 初期Mapと背景レイヤーの設定。下記参照 |
| `baseLayerOverrides` | IDごとの上書き。`baseMapOptions.baseLayerOverrides`とマージし、最上位の値を優先 |

`plugins`の各項目にはID、`[definitionOrId, options]`、`{ plugin: definitionOrId, options }`を使えます。配列・オブジェクト形式は明示的なオプションを使います。未インストールの必須依存先は空のオプションで自動インストールされます。設定が必要な依存先は利用側より先に指定してください。[プラグインの選択](PLUGINS.ja.md#choosing-plugins)を参照してください。

任意の実装は要求されたときに読み込みます。

<a id="base-map-options"></a>

### 背景地図のオプション

| `baseMapOptions`の項目 | 標準値／意味 |
| --- | --- |
| `mapOptions` | `{}`。Leaflet Mapコンストラクターのオプション |
| `center` | `[35.681236, 139.767125]`。初期の緯度・経度 |
| `zoom` | `10` |
| `baseLayers` | 背景レイヤーの定義。標準はIDが`osm`のOpenStreetMap |
| `selectedBaseLayerId` | 生成時の定義から選ぶ初期レイヤー |
| `tileUrl`, `tileOptions` | 標準の定義を使う場合のタイルレイヤーの変更 |
| `baseLayerOverrides` | IDごとの定義の上書き。入れ子のタイル`options`もマージ |

定義には`id`と`url`が必要です。任意項目は`label`、`provider`、`category`、`options`（帰属表記を含むLeafletのタイル設定）、`attributionLabel`、`isDefault`、`visibleInSelector`です。後からプロバイダープラグインが追加する定義は、初期選択にはなりません。提供元やセレクターの設定は[プラグインガイド](PLUGINS.ja.md)を参照してください。

別途公開される`createBaseMap(container, options = {})`は、これらの背景地図オプションを受け取り、`{ map, tileLayer, baseLayer, baseLayers, baseLayerManager }`を返します。独立したMapを生成し、後処理は呼び出し側の責任です。その結果をTiliaアプリケーションに注入することはできません。

<a id="application-methods"></a>

## アプリケーションのメソッド

| API | 戻り値／動作 |
| --- | --- |
| `ready`, `whenReady()` | 同じPromise。指定プラグインのインストール後に`app`で解決 |
| `use(definitionOrId, options = {})` | 不透明で不変のハンドル`{ id }`で解決するPromise |
| `unuse(idOrHandle)` | 削除完了のPromise。IDまたは`use`のハンドルを指定 |
| `hasPlugin(id)` | プラグインが有効かを示す真偽値 |
| `listPlugins()` | 有効化順に並ぶIDの不変配列 |
| `load(input)` | 選んだ入力ハンドラーの結果で解決するPromise |
| `destroy()` | 終端となるアプリケーションの後処理完了を共有するPromise |
| `map`, `getMap()` | アプリケーション所有のLeaflet Mapを借用 |
| `listBaseMaps()` | 登録済みの背景地図のメタデータ一覧（凍結済みのスナップショット） |
| `getSelectedBaseMap()` | 選択中の背景地図のメタデータ。未選択の場合は `null` |
| `selectBaseMap(id)` | ID で背景地図を選択し、そのメタデータを同期的に返す |
| `getBaseLayer()` | 現在のLeafletタイルレイヤーを借用。未選択なら`null` |
| `getBaseMap()` | 既存のアプリ所有Mapと現在のタイルレイヤー（未選択なら`null`）を参照する新しいラッパー`{ map, tileLayer }`。Mapやレイヤーは生成しない |
| `entries`, `domains`, `selection`, `rendering` | 下記の操作権限を保護する機能群 |

通常の処理前に準備完了を待ってください。起動失敗時は自動で後処理を開始します。準備完了は指定プラグインのセットアップまでを対象とし、プラグインが始めたバックグラウンド読み込みや描画完了は待ちません。

<a id="select-a-base-map"></a>

### 背景地図を選択する

```js
await app.ready;
const current = app.getSelectedBaseMap();
const next = app.listBaseMaps().find(map => map.visibleInSelector && map.id !== current?.id);
if (next) app.selectBaseMap(next.id);
```

一覧は `rank` の昇順、同じ `rank` では ID 順です。各要素は凍結済みのメタデータで、レイヤー生成関数は含みません。`visibleInSelector` が false の地図も ID で選択できます。組み込みのセレクターにも選択結果が反映されます。

すでに選択中の ID を指定すると、現在のレイヤーを再利用します。未登録または削除済みの ID を指定すると `BASE_MAP_PROVIDER_UNKNOWN`、レイヤーの生成や地図への追加に失敗すると `BASE_MAP_SELECTION_FAILED` が発生します。いずれの場合も元の選択を維持します。選択中のプロバイダーが削除された場合は、残っている既定の候補を優先し、次にその他の候補を一覧の順序に従って試します。いずれも選択できなければ、背景地図は未選択になります。`destroy()` の開始後は、これら3つのメソッドはいずれも `APP_DESTROYED` を投げます。

<a id="install-and-remove-plugins"></a>

### プラグインをインストール・削除する

```js
await app.use("tilia-file-import");
console.log(app.listPlugins());
await app.unuse("tilia-file-import");
```

必須依存先から順にインストールします。有効なプラグインに`use`を呼んでも、再設定せずハンドルを返します。依存するプラグインやエントリーのプロバイダーリースが必要とする間は、削除を拒否することがあります。先に利用側とそのエントリーを削除してください。存在しない有効な形式のIDの削除は何もしません。削除失敗で後処理の義務が残る場合、所有者が安全と指定した義務だけを再試行できます。ライフサイクルの規則は[プラグイン開発](PLUGIN-OPERATIONS.ja.md)を参照してください。

<a id="load-a-file"></a>

### ファイルを読み込む

`load`は準備完了を待ち、該当する登録済みハンドラーに振り分けます。URL文字列をfetchする機能や、キャンセル用の公開第2引数はありません。

```js
const response = await fetch("../samples/embed/biwakososui.gpx");
if (!response.ok) throw new Error(`GPX request failed: ${response.status}`);
const file = new File([await response.text()], "biwakososui.gpx", {
  type: "application/gpx+xml",
});
const { entry } = await app.load(file);
console.log(entry.id);
```

GPXハンドラーは`{ entry, name }`、JPEGハンドラーは`{ entry, name, locationSource }`を返します。`entry`はスナップショットで、Leafletレイヤーではありません。ハンドラーがない場合や競合する場合は失敗します。ファイル・URL入力の操作部品はユーザーの入力を受け付けます。起動時の既定ファイルが不要なら、READMEの例のようにfetchを省き、それらを使えます。

<a id="destroy-an-application"></a>

### アプリケーションを破棄する

`destroy()`はアプリケーションを直ちに終端状態にし、所有作業をabortして、エントリー、プラグイン、リソースの後処理を行い、最後にMapを取り除きます。コンテナーを再利用する前に完了を待ちます。

```js
await app.destroy();
```

コンテナーは残ります。借用したMapを独自に取り除いたり、破棄後に古いMapや保持済みの操作機能を使ったりしないでください。Mapに付随するリソースはMapとともに終了し、無関係なホストのタイマーやページのリスナーはホストの責任です。Leafletの共有document基盤は個別のMapから独立しています。

ホストからの反復`destroy()`呼び出しは、拒否を含む同じ完了Promiseを共有し、失敗した後処理を自動再試行しません。成功すれば同じコンテナーに異なるMapを持つ新しいアプリケーションを作れますが、失敗時は即座の再利用を保証しません。必要なリソース引き継ぎを待つ場合があり、完了はキャンセルに協力しない全タスクの終了を保証するものではありません。

終了開始後も`ready`／`whenReady()`、`destroy()`、`hasPlugin()`、`listPlugins()`は利用できます。検出結果は`false`／空配列になります。その他の操作と保持済みの操作機能は利用が禁止されます。準備Promiseが未確定の間にホストの`destroy()`が実行されると、直ちに`APP_DESTROYED`で拒否し、その後の起動失敗でも変わりません。起動処理の失敗ハンドラーが既に準備Promiseを起動エラーで拒否していれば、自動後処理や後のホスト破棄でもそのエラーを保持します。優先順位は準備Promiseの確定順で決まり、内部タスクが最初に例外を投げた時刻では決まりません。確定済みの準備結果は変わりません。準備と後処理は別のPromiseで、互いの完了を待ちません。

<a id="semantic-and-display-apis"></a>

## 意味上のデータと表示のAPI

<a id="entries-and-domain-views"></a>

### エントリーとドメインビュー

エントリーのスナップショットは`{ id, domain, visible }`です。IDはアプリケーション内での識別子です。`domain`は`"gpx"`という文字列ではなく、`gpxDomainKey`などの型付きキーです。ドメインの`get(id)`は`{ entry, revision, snapshot }`を返し、不在や別ドメインの場合は例外になります。後の更新で既存スナップショットは変わらないため、必要に応じて最新ビューを取得してください。

`app.domains`は`gpx`と`photo`を公開します。作成には対応する`tilia-gpx-domain`または`tilia-photo-domain`を直接、または依存先としてインストールする必要があります。入力ハンドラーはファイルを解析し、レンダラーはデータを表示します。正規化されたデータをプログラムから作成するだけなら、どちらも不要です。

| `app.entries`メソッド | 戻り値／動作 |
| --- | --- |
| `list()` | 挿入順の不変エントリー配列 |
| `get(id)` | エントリーのスナップショットまたは`null` |
| `setVisible(id, visible)` | エントリーのスナップショットで解決するPromise。表示指定は真偽値 |
| `remove(id)` | 削除したスナップショット、不在時は`null`で解決するPromise |
| `clear()` | 削除対象エントリーの不変配列で解決するPromise |
| `subscribe(listener, { emitCurrent = true } = {})` | ハンドル`{ unsubscribe() }` |

エントリー全体の表示切り替えは、ドメインのリビジョンや選択を変更しません。`clear`は挿入の逆順に削除し、後処理失敗後も残りを試み、最後に一つのまとめたイベントを通知します。後処理が失敗しても削除自体は確定することがあります。[エラー](#errors-and-extension-boundary)を参照してください。

`emitCurrent`がtrueなら、購読時に最初に`entries.list()`を受け取ります。以降の通知はイベントです。

| `type` | その他の項目 |
| --- | --- |
| `created` | `current`（エントリーのスナップショット） |
| `domain-changed` | `entry`, `previousRevision`, `revision`, `change` |
| `visibility-changed` | `previous`, `current`（エントリーのスナップショット） |
| `removed` | `previous`（エントリーのスナップショット） |
| `cleared` | `removed`（エントリー配列） |

変更だけを受け取る場合は、初期一覧を別途取得します。

```js
const initialEntries = app.entries.list();
const subscription = app.entries.subscribe((event) => {
  console.log(event.type);
}, { emitCurrent: false });
// When the host no longer needs updates:
subscription.unsubscribe();
```

<a id="revision-checked-commands"></a>

### リビジョンを検証するコマンド

両ドメインは`create(value, { visible = true, signal } = {})`を公開し、新しい**エントリーのスナップショット**で解決するPromiseを返します。`signal`を渡す場合はAbortSignalです。公開前のキャンセルは作成を阻止しますが、コミット後のキャンセルは取り消しません。

更新のシグネチャは`(id, value, { expectedRevision })`で、**ドメインビュー**で解決するPromiseを返します。`expectedRevision`は必須で、現在の整数リビジョンと一致する必要があります。意味上のデータ・設定の変更ではリビジョンが進み、変更なしの場合は進みません。Photoのプレビューリソースだけの変更でも、意味上のリビジョンが変わらない場合があります。

コマンド前に最新リビジョンを取得し、他の利用側も編集する場合は古いリビジョンのエラーに対応します。スナップショットを直接変更しないでください。値が不要なコマンドも第3引数にオプションを指定します。

```js
const view = app.domains.gpx.get(entry.id);
await app.domains.gpx.recomputeDerived(entry.id, undefined, {
  expectedRevision: view.revision,
});
```

<a id="gpx-data-and-commands"></a>

### GPXデータとコマンド

`app.domains.gpx.create(document)`は正規化されたデータ、または`{ data: document, preferences }`を受け取ります。対応するGPXの部分集合であり、任意のXML拡張を無損失で保持するものではありません。

- 文書：`{ name, metadata, tracks, routes, waypoints }`。
- トラック：`{ name, description, segments: [{ points }] }`。
- ルート：`{ name, description, points }`。ウェイポイントは個別の点。
- 点：`{ lat, lon, elevation, timestamp, name, description, symbol }`。

座標は`lon`を使います（Leafletでは多くの場合`lng`です）。緯度・経度は地理的な範囲内の有限数です。標高は有限数または`null`、時刻はUnixミリ秒の有限数または`null`です。標高・時刻の省略値は`null`になります。メタデータは`name`、`description`、`timestamp`に対応します。トラック・ルート・ウェイポイントは標準で空配列です。指定するトラックには`segments`配列、セグメント・ルートには`points`配列が必要です。

設定の標準値は`tracksVisible`、`routesVisible`、`waypointsVisible`がすべてtrue、`trackVisibility: {}`、`routeVisibility: {}`、`stylePresetId: "default"`です。トラック別・ルート別の表示指定は0始まりのインデックスをオブジェクトのキーにし、未指定の項目は表示します。スナップショットは`{ data, preferences, derived }`で、GPXの`derived.defaultStyleIndex`は作成時に割り当てる組み込みパレットの0始まりのインデックスです。明示プリセットを指定した場合も、新規GPXは1色分の枠を使います。組み込みレンダラーでは`"default"`のとき全トラック・ルートに割り当て色を使い、`replaceData()`でも割り当てを維持します。未知のIDには先頭色を使います。

```js
const entry = await app.domains.gpx.create({
  name: "Example track",
  tracks: [{
    segments: [{ points: [
      { lat: 35.68, lon: 139.76, elevation: 10 },
      { lat: 35.69, lon: 139.77, elevation: 20 },
    ] }],
  }],
});
const view = app.domains.gpx.get(entry.id);
const updated = await app.domains.gpx.updatePoint(entry.id, {
  target: { kind: "track-point", trackIndex: 0, segmentIndex: 0, pointIndex: 1 },
  patch: { elevation: 25 },
}, { expectedRevision: view.revision });
console.log(updated.revision);
```

| GPX更新メソッド | 値の引数 |
| --- | --- |
| `replaceData` | 新しい文書。設定を保ち、範囲外のトラック・ルート表示指定を除く |
| `updatePoint` | `{ target, patch }`。patchは`lat`, `lon`, `elevation`, `timestamp`に対応 |
| `setCategoryVisibility` | `{ category: "tracks" \| "routes" \| "waypoints", visible }` |
| `setTrackVisibility` | `{ trackIndex, visible }` |
| `setRouteVisibility` | `{ routeIndex, visible }` |
| `setStylePreset` | 空でないプリセットID。表示上の解釈はレンダラーの責務 |
| `recomputeDerived` | `undefined`。GPXでは現在何も変更しない |

点のpatchで標高・時刻を消すには`null`を使います。指定する値を`undefined`にはできません。トラック・ルートの表示インデックスは範囲内の整数、`visible`は真偽値が必要です。未指定のインデックスに`true`を保存すると、既に実効的に表示されていても保存された設定が変わり、リビジョンが進みます。エントリー全体の表示と、種類・トラック・ルートごとの設定は別の操作です。

ルートの表示条件は`entry.visible && preferences.routesVisible && preferences.routeVisibility[routeIndex] !== false`です。条件を満たさない場合は、接続線とすべての番号付きマーカーが非表示になります。表示対象のルートについて、組み込みレンダラーが接続線を描くのは、点が2つ以上あり、そのエントリーの **Route connecting lines** がオンの場合だけです。**Layers** のこの設定は既定でオンです。切り替えても、マーカー、表示設定（`preferences`）を含むスナップショット、リビジョン、選択は変わりません。

個別設定は`app.domains.gpx.get(id).snapshot.preferences.routeVisibility`で読み取り、種類・エントリー全体の切り替えでは保持します。`replaceData`はインデックスごとに設定を保持し、範囲外の指定を除き、新しいインデックスは表示を標準とします。`setRouteVisibility`は`setTrackVisibility`と同じく、上記のリビジョン検証付き更新の共通契約に従います。公開APIは意味的な選択を維持し、Layersのチェックボックスはその操作で不可視になる選択だけを条件付きで解除します。

### GPX 入力の制限

`tilia-gpx-domain` の初期化オプションで設定します。指定した値で provider を初期化するため、依存プラグインより先に列挙してください。

```js
const app = createDefaultTiliaApp("map", {
  plugins: [
    ["tilia-gpx-domain", {
      advisoryLimits: { maxRoutes: null, maxRoutePointsPerRoute: 150 },
      hardLimits: { maxFileBytes: 12 * 1024 * 1024 },
    }],
    "tilia-gpx-input",
  ],
});
await app.ready;
const gpx = app.domains.gpx;
const advisory = gpx.getAdvisoryLimits();
const hard = gpx.getHardLimits();
```

Advisory Limits は GPX ドメインが提供する参照値です。適用方法は各機能が決めます。標準 GPX Input はルートの件数制限に適用します。

| Advisory 項目 | 既定値 | 単位 |
| --- | ---: | --- |
| `maxRoutes` | 20 | 1 GPX 文書あたりのルート数 |
| `maxRoutePointsPerRoute` | 100 | 1 ルートあたりの点数 |

Advisory Limits の各項目には非負の安全な整数、またはその項目を無制限にする `null` を指定できます。`0` は該当要素を 1 つも許容しません。Hard Limits は XML 入力境界で必ず適用します。

| Hard 項目 | 既定値 | 単位 |
| --- | ---: | --- |
| `maxFileBytes` | 10,485,760（10 MiB） | 読込前の File／Blob のバイト数 |
| `maxXmlCodeUnits` | 10,485,760 | XML 事前走査前の UTF-16 コード単位数（`String.length`） |
| `maxXmlElements` | 400,000 | 拡張や外国名前空間を含む XML 要素の総数 |
| `maxXmlDepth` | 256 | ルート要素を 1 とする XML 要素の深度 |
| `maxXmlAttributesPerElement` | 256 | 要素あたりの属性数。名前空間宣言を含む |
| `maxTotalPoints` | 100,000 | 文書全体で採用する `wpt`・`rtept`・`trkpt` の合計 |

Hard Limits の各項目には正の安全な整数が必要です。信頼されたホストはより大きな有限値に設定できます。既定値は運用上の初期値です。両設定とも部分指定が可能で、省略や `undefined` の項目には既定値を適用します。設定全体の `null`、未知の項目、不正値は既存のプラグイン初期化エラーの原因となる `TypeError` を発生させます。

getter は、読み取り Scope と provider が有効な間、初期化時に確定した値の凍結オブジェクトをホストと依存プラグインに返します。設定は provider ごとに保持します。設定を持たないカスタム GPX provider では既定値を返します。設定はエントリーの snapshot や revision とは独立しています。

直接呼び出す場合は、`src/gpx/parse.js` の `parseGpxFile(file, options)` または `parseGpxText(xml, options)` を利用します。Advisory Limits は `routeLimits`、Hard Limits は `hardLimits` で上書きできます。どちらも既定値は上の表のとおりです。`enforceImportLimits: false` は `routeLimits` に優先し、ルート件数とルートごとの点数の制限のみを無効にします。`createDomParser` で XML パーサーの生成関数を指定できます。

ファイル取込では取消確認後、FileReader の生成前にバイト数を確認します。テキストの UTF-16 コード単位数を確認してから、DOMParser の呼び出し前に DOCTYPE の有無と XML 構造の 3 項目を事前走査します。XML と GPX ルート要素の検証後、canonical 変換前に採用対象の総点数を確認します。ルート件数の判定と座標検証は従来の解析経路で行います。Hard Limits を超える入力は対応する段階で拒否されます。標準 Input は解析に成功してからエントリーを作成します。

Advisory Limits は canonical GPX モデルから独立した設定です。`gpx.create()` と `replaceData()` では、取込上限を超えるデータも登録できます。Editor はルートやルート点の追加時に Advisory Limits を確認します。上限を超える既存データでも、編集、削除、並べ替え、Undo／Redo を行えます。Save Copy と GPX Export は Advisory Limits による警告や拒否を行いません。Import は取込先の Advisory Limits と Hard Limits を適用するため、保存・出力したコピーが拒否される場合があります。リモート取込には独立した[ネットワーク制限](PLUGINS.ja.md#入力設定)があります。

### トラックの表示モード

GPX Domain の初期値は `"track"` です。初期値を変更するには、コンストラクタの `plugins` で依存側より先に Domain を指定します。次の埋め込み例では、Settings パネルを省略しています。

```js
const app = createDefaultTiliaApp("map", {
  plugins: [["tilia-gpx-domain", { presentationMode: "segment" }], "tilia-gpx-renderer"],
});
await app.ready;
const gpx = app.domains.gpx;
const initialMode = gpx.getPresentationMode();
const subscription = gpx.subscribePresentationMode(mode => console.log(mode));
await gpx.setPresentationMode("track");
subscription.unsubscribe();
```

Viewer の **Settings → GPX track display** では、Track mode と Segment mode をラジオボタンで選べます。パネルを追加するには `plugins` に `"tilia-settings"` を指定します。

`setPresentationMode(mode)` は要求を呼び出し順に処理します。まずアプリの希望モードを設定し、値が変わった場合に `subscribePresentationMode` が通知します。その後、エントリーごとにモードを反映します。新規インポートと編集コピーは希望モードを継承します。各エントリーに確定した値は `snapshot.derived.presentationMode` です。setter の Promise は対象エントリーへの反映が完了すると解決します。地図の描画完了は `app.rendering.getStatus(id)` の対象です。

反映中にエラーが発生すると Promise は拒否されます。希望モードと、その時点までに確定したエントリーの変更は保持されるため、エントリー間でモードが一時的に異なることがあります。原因を取り除いて `await gpx.setPresentationMode(gpx.getPresentationMode())` を再実行するか、Settings の再試行ボタンを使います。希望モードと一致しているエントリーはリビジョンを維持し、残りのエントリーだけを更新します。

`getPresentationStatus()` は `{ mode, state }` を返します。`mode` は希望モード、`state` はエントリーへの反映状態（`"applying"`、`"applied"`、`"failed"`）です。`subscribePresentationStatus(listener, options)` は同じ形式で状態遷移を通知します。同じモードへの再試行もこの購読で追跡できます。

モードと反映状態の購読はどちらも初期値を即時通知し、`{ emitCurrent: false }` で初期通知を省略できます。購読は利用側の Scope または GPX provider の登録が終了すると解除されます。Domain を再導入した場合は新たに購読してください。返されたハンドルの `unsubscribe()` は繰り返し呼び出せます。設定はメモリ上に保持します。

`getPresentationProfile(id, { target } = {})` は `{ entryId, revision, mode, profiles }` を返します。対象とサンプルの構造は `getElevationProfile` と共通で、各サンプルに `lat` と `lon` が加わります。Track mode では、同じトラックの空でないセグメントを結ぶ区間を `inferred-gap` とし、距離に含めます。Segment mode では各セグメントの先頭を `start` とし、直前の区間の累積距離を引き継ぎます。各トラックの距離はゼロから始まります。どちらのモードでも、累積上昇量には記録区間のみを使います。既存の距離・標高・最近傍クエリ、写真の時刻照合、GPX出力は従来の意味を維持します。

<a id="gpx-targets-and-queries"></a>

### GPXの対象指定とクエリ

対象のインデックスは0始まりです。

| `kind` | 必須のインデックス項目 |
| --- | --- |
| `document` | なし |
| `track` | `trackIndex` |
| `segment` | `trackIndex`, `segmentIndex` |
| `route` | `routeIndex` |
| `track-point` | `trackIndex`, `segmentIndex`, `pointIndex` |
| `route-point` | `routeIndex`, `pointIndex` |
| `waypoint` | `waypointIndex` |

クエリは同期処理で、`entryId`と`revision`および下記の項目を持つ不変の結果を返します。対象に`revision`を含めると、古いインデックスの使用を拒否できます。不在の対象は失敗しますが、存在する空の経路は空の結果を返せます。

| メソッド | 結果の項目／対応する対象 |
| --- | --- |
| `getDocument(id)` | `document` |
| `getExtent(id, { target } = {})` | `bounds: { southWest: { lat, lon }, northEast: { lat, lon } }`または`null`。全種類 |
| `getDistance(id, { target } = {})` | `recordedMeters`, `inferredGapMeters`, `totalMeters`。文書、トラック、セグメント、ルート |
| `getPathProfile(id, { target } = {})` | `profiles: [{ target, samples }]`。文書、トラック、セグメント、ルート |
| `getElevationProfile(id, { target } = {})` | `getPathProfile` の互換エイリアス。オプション、戻り値、例外は同じです。 |
| `getNearestPoint(id, { target, coordinate })` | `match: { target, point, distanceSquared }`または`null`。トラック、セグメント、ルートの明示指定が必須 |

範囲・距離・両プロファイルのクエリは、指定がなければ文書全体を対象にします。経路プロファイルの各サンプルは`{ locator, distanceMeters, elevation, edgeKind }`を含み、`edgeKind`は`start`、`recorded`、`inferred-gap`です。標高の欠落は`null`のままです。文書全体の経路プロファイルに独立したウェイポイントは含めません。トラックのセグメント間の隙間は、記録距離とは別の推定距離に加算します。

最近点クエリは既存の点を緯度・経度差の二乗で比較します。`distanceSquared`の単位は度の二乗で、メートルではありません。セグメント上を補間した点を返すものでもありません。有限数の`{ lat, lon }`と経路対象を明示してください。

```js
const distance = app.domains.gpx.getDistance(entry.id);
const nearest = app.domains.gpx.getNearestPoint(entry.id, {
  target: { kind: "track", trackIndex: 0 },
  coordinate: { lat: 35.685, lon: 139.765 },
});
console.log(distance.totalMeters, nearest.match?.target);
```

<a id="photo-data-commands-and-previews"></a>

### Photoデータ、コマンド、プレビュー

`app.domains.photo.create(value)`はデータそのもの、または`{ data, preferences, blob }`を受け取ります。任意の`blob`は所有されるプレビューリソースを提供します。

| データ項目 | 意味／標準値 |
| --- | --- |
| `name` | `"photo"` |
| `coordinate` | 地理的な範囲内の`{ lat, lon }`または`null` |
| `capturedAt` | 有限のUnixミリ秒または`null` |
| `make`, `model` | カメラの文字列。標準は`""` |
| `source` | `{ mediaType, size }`。標準は`"application/octet-stream"`と`0`バイト |

正規化後のデータには`hasGps`が加わります。`requestedTimeMode`は`auto`、`local`、`utc`、または`+09:00`・`-05:00`・`+05:30`などの固定オフセットで、標準は`auto`です。`+0900`は`+09:00`、`Z`は`+00:00`に正規化します。時は00–23、分は00–59です。スナップショットは`{ data, preferences, derived }`で、派生項目は`resolvedTimeMode`、`inferredTimestamp`、`inferredLocation`、`locationSource`です。

GPXによる推定位置はEXIF座標とは別に保持され、位置ソースは `gpx-time-inference` になります。撮影時刻の候補ごとに、確定した作成順にエントリーを走査し、GPX内のトラック、セグメント、点の順で、最初の時刻完全一致点を見つけた時点で探索を終了します。一致点がなければ、全補間候補を、撮影時刻から最寄りの端点までの時間差、次に両端点の時間差の順に比較します。両方が等しければ走査順の先着を採用します。セグメント内・間の候補には同じ基準を適用します。セグメント内では無効な時刻を飛ばし、隣接セグメント間では実際の終点・始点の両方に有効な時刻を必要とします。時刻の昇順・降順を問わず、両端の時間差には上限を設けません。補間は同一エントリーの同一トラック内に限り、時刻範囲外への外挿は行いません。Track mode と Segment mode の切替は写真の推定に影響しません。

旧 `captureTimeline()` の時刻順データでは、所属が確認できる同一エントリー・トラック・セグメント内で補間します。エントリーIDには数値と文字列を使用でき、値と型の両方で識別します。例えば `1` と `"1"` は別のエントリーです。全点に所属情報がない場合は単一時系列として扱います。時刻完全一致には所属情報を必要としません。

固定オフセットはEXIFの壁時計の年月日時分秒を指定された時差で解釈し、`capturedAt`自体は書き換えません。JPEG入力はEXIFのDateをUnixミリ秒として保存し、推定時に同じブラウザ環境のローカル暦フィールドを読みます。プログラムから`capturedAt`を指定する場合も、ローカルDateとして読んだ暦フィールドが意図する壁時計になる値を渡してください。`local`は従来どおり、その値を時点として解釈します。

| Photo更新メソッド | 値の引数 |
| --- | --- |
| `replaceData` | データオブジェクトを直接指定。任意で自身の`blob`プロパティを含める。設定は保持（下記参照） |
| `setRequestedTimeMode` | 上記のプリセットまたは固定オフセット |
| `recomputeDerived` | `undefined`。位置・時刻の推定を明示的に再計算 |

`replaceData(id, data, { expectedRevision })`はデータオブジェクト自体を正規化します。作成時のラッパー`{ data, preferences, blob }`は置換形式ではありません。部分更新ではなく全データの置換で、省略したデータ項目は標準値になります。他の項目を保つには`{ ...view.snapshot.data, name: "renamed.jpg" }`などを渡してください。設定は変更しません。自身の`blob`プロパティを省略すると現在のプレビューリソースを保持し、`Blob`を指定すると追加または置換、`null`または明示的な`undefined`を指定すると解除します。同じBlobを渡した場合はリソースを保持します。プレビューだけの追加・置換・解除では意味上のリビジョンは変わらず、`domain-changed`イベントも発行しません。リソースの置換・解除は古いプレビューハンドルを無効にし、そのURLを破棄します。公開スナップショットにBlobリソースは含みません。

第3引数には`{ expectedRevision }`が必要です。記録済みGPS座標を優先し、GPSがない場合は利用可能な時刻付きGPXを使って推定します。後のGPX変更は確定済みPhotoの自動再計算を行いません。適切な対応がない場合、明示的な再計算も失敗することがあります。

`getPreview(id)`はリソースがなければ`null`、あればハンドルを返します。

| 項目 | 意味 |
| --- | --- |
| `signal` | プレビュー・利用側が無効になった場合、またはハンドル解放時にabort |
| `isCurrent()` | 引き続き使えるか |
| `readUrl()` | 現在のオブジェクトURL。無効な場合は例外 |
| `release()` | この利用側の使用を終了。プロバイダー所有のURLは失効させない |

公開の`handle.url`はありません。signalのabort時には表示画像の参照元を消し、ビューを閉じる際はハンドルを解放してください。URLを自分で失効させないでください。プラグインは`{ scope }`で所有する子孫Scopeに使用を結び付けられます。ホストからの呼び出しは標準でアプリケーションの利用側の寿命に従います。

<a id="semantic-selection"></a>

### 意味上の選択

| `app.selection`メソッド | 戻り値／動作 |
| --- | --- |
| `getCurrent()` | 不変の`{ entryId, domain, ref }`または`null` |
| `request(candidate)` | 選択されたスナップショットで解決するPromise |
| `clear({ ifCurrent } = {})` | `undefined`で解決するPromise。選択スナップショットを指定すると、エントリー・ドメイン・参照が一致する場合だけ解除 |
| `subscribe(listener)` | 変更だけを通知する`{ unsubscribe() }` |
| `subscribeRequests(listener)` | `{ unsubscribe() }`。成功した要求の選択スナップショットを通知。同じ選択への反復要求も含む |

対応するドメインのファサードから候補を作ります。

```js
const candidate = app.domains.gpx.selection.createCandidate(entry.id, {
  kind: "track", trackIndex: 0,
});
await app.selection.request(candidate);
const current = app.selection.getCurrent();
const selectedTrack = app.domains.gpx.selection.resolve(current.entryId, current.ref);
```

GPX候補には上記の種類とインデックスを使い、呼び出し側のリビジョンは指定しません。Photoは標準対象を使う`app.domains.photo.selection.createCandidate(id)`です。候補は一つのアプリケーションの一つの利用側に発行される不透明な値です。自作、シリアライズ、アプリケーション／プラグインcontext間の受け渡しをしないでください。ドメインの`selection.resolve(id, ref)`は不変のドメインデータ、解決不能な参照なら`null`を返します。不正な参照、不在・別ドメインのエントリーは例外になる場合があります。

選択イベントは`{ previous, current, reason }`です。reasonは`requested`、`cleared`、`refreshed`、`remapped`、`domain-invalidated`、`entry-removed`、`resolution-failed`です。`subscribeRequests`は初期通知をせず、解除やドメイン更新に伴う調整も通知しません。要求通知は状態変更通知の後に行いますが、終了や利用側の無効化で通知されない場合があります。初期状態は別途`getCurrent()`で取得してください。ドメイン更新では参照を調整または無効化し、エントリー削除でその選択を消します。非表示化、レンダラー削除、ポップアップを閉じる操作では意味上の選択を消しません。同梱のサードパーティプラグイン x-gpx-editor は、セマンティック選択とは独立して、編集用ドラフトの選択状態を管理します。

<a id="rendering-status"></a>

### 描画状態

| `app.rendering`メソッド | 戻り値／動作 |
| --- | --- |
| `getStatus(id)` | 不変の状態。描画コントローラーがなければ`null` |
| `list()` | 不変の状態配列 |
| `subscribe(listener, { emitCurrent = true } = {})` | ハンドル。最初は状態配列、以降は個別の状態を通知 |
| `retry(id)` | 現在の意味上のデータの新規ビルドを要求し、同期的に状態を返す。表示完了は待たない |

状態には`entryId`、`domain`、`state`、`visible`、`semanticRevision`があります。`state`は`unavailable`、`building`、`active`、`failed`です。世代の項目は`currentToken`／`currentRevision`、`pendingToken`／`pendingRevision`、`fallbackToken`／`fallbackRevision`、`fallbackDisplayed`です。トークンは不透明な値として扱ってください。`lastFailure`はエラー要約または`null`、`cleanupResidualCount`は未完了の後処理記録数です。

`retry(id)`は`active`・`building`を含む全4状態のコントローラーで利用でき、進行中の試行を置き換えます。レンダラー導入済みなら現在の意味上のリビジョンで非同期ビルドを新たに予約し、未導入ならビルドせず`unavailable`のままです。コントローラーがなければ通常の`Error("Entry not found")`を投げます。破棄後の`app.rendering`取得は`APP_DESTROYED`、保持済み描画ファサードは`RENDERING_TERMINATED`を投げる場合があります。後のビルド失敗は戻り値のPromiseではなく状態で報告します。意味上のデータ・リビジョンは変えず、表示成功を保証せず、残存する後処理の明示的な再試行でもありません。

描画が利用不可なのは、レンダラー未導入の場合もあります。失敗しても確定済みデータは巻き戻しません。置き換え中は代替表示が残ることがあり、そのリビジョンと意味上のリビジョンを状態で区別できます。世代モデルは[アーキテクチャ（英語）](ARCHITECTURE.md)を参照してください。

<a id="capabilities-for-owned-plugin-views"></a>

### プラグインが所有するビュー向けの操作

プラグイン所有の物理入力API（`context.interactions`と地図購読）の寿命・仲裁の保証は、[公開インタラクション契約](INTERACTIONS.ja.md)を参照してください。意味上の選択とは別であり、`app.interactions` APIではありません。

PluginContextも利用側ごとの寿命を持つエントリー・ドメイン・選択・描画ファサードを公開します。一部の操作には、ホストコードが通常作らないScopeが必要です。

- `entries.bindPresentationLifetime(id, { scope })`は利用側より下にある所有された子Scopeを必須とします。エントリー削除で子を終了し、返される`{ dispose() }`で先に終了させることもできます。
- `rendering.suppress({ entryId, domain: gpxDomainKey, target, expectedRevision, scope })` は、`dispose()` を持つ GPX 描画抑制リースを返します。レンダラーが管理するエントリーの描画全体には `{ kind: "document" }`、個別のトラックには `{ kind: "track", trackIndex }` を指定します。取得時には現在のセマンティックリビジョンと、利用側に属する Scope を渡します。リースは明示的な解放、Scope の終了、対象の失効のいずれかで終了します。同じ対象に複数のリースを取得でき、最後の文書リースを解放した後も有効なトラックリースは効き続けます。
- `rendering.getSuppressionSnapshot()`は不変の`{ entryId, domain, ref }`配列を返します。`subscribeSuppression(listener, { scope, emitCurrent = true } = {})`は`{ unsubscribe() }`を返し、スナップショット配列を通知します。Scopeの標準は利用側で、指定する場合も利用側に属する必要があります。

結び付け・抑制の`dispose()`はPromiseを返します。これらはレンダラーのレイヤーや任意ドメインの抑制を公開するものではありません。所有Scope、サービス、登録、非同期処理は[開発ガイド](PLUGIN-OPERATIONS.ja.md)を参照してください。

文書リースには適用完了を表す Promise の `applied` もあります。取得時に論理上の抑止が有効になります。代わりの地理形状を表示する前に `applied` を待ってください。コアが対象エントリーのレンダラー管理下の描画が撤去されたことを確認すると成功します。リースが有効な間は後続世代も対象の描画を公開できません。完了確認には描画台帳を使い、構築中の世代、世代全体の後始末、独自オーバーレイの終了は待ちません。

撤去に失敗した場合、確認時に描画が残っている場合、完了前にリースを利用できなくなった場合、`applied` は拒否されます。リースの解放、所有 Scope の終了、エントリーの削除でも待機は終了します。拒否後の解放は呼び出し側か所有 Scope が行います。既存の利用側は引き続き `dispose()` だけを使えます。トラックリースのハンドルと適用時期は従来どおりです。

Scope の終了時、文書リースは子 Scope の後始末の試行後に登録済みの解放処理が実行されるまで有効です。プラグインが代わりに表示するレイヤーを子 Scope に置けば、後始末が成功したときに原本の描画再開前に撤去できます。子 Scope の後始末が失敗した場合も Scope は解放処理を試み、残った後始末の失敗を報告します。トラックリースは所有 Scope が終了処理に入った時点で無効になります。

抑制はドメインの対象に結び付き、レンダラーの再構築・解除・再インストールをまたいで維持されます。文書リースの正規参照は `{ kind: "document" }` で、`replaceData` を含むリビジョン変更をまたいで有効です。非構造的な変更ではトラック参照を最新リビジョンに調整します。`replaceData` は構造が同じ場合でも以前のトラックリースを失効させます。エントリー削除時には、そのエントリーの全リースが失効します。描画の再開時には最新のデータと可視性設定を使います。文書抑制で破棄された旧世代は、新しい世代の構築中にも再表示されません。

抑制中も永続的な可視性設定、セマンティックリビジョンと選択、canonical データへの問い合わせは保持されます。文書抑制はレンダラー管理下の地図レイヤーと操作権限を取り除き、既存の地理的な presentation ハンドルを失効させます。その間、当該エントリーのすべての参照からの presentation 解決は `null` を返します。描画再開後は新しいハンドルを解決できます。

Layers の **Fit** は canonical GPX データから対象の範囲や地点（ウェイポイント、ルートポイント）を取得するため、レンダラーがない場合や描画抑制中も利用できます。Fit は選択を変更せず、ポップアップの開閉も要求しません。

独自の地図オーバーレイの撤去と復元は、そのレイヤーを所有するプラグインが管理します。抑制に従う必要がある補助描画は、`rendering.subscribeSuppression()` で変更を購読し、表示の可否を判断するときに `rendering.getSuppressionSnapshot()` で現在の状態を確認します。`x-distance-markers` と `x-milestone` の距離標がこの方式を使用しています。

<a id="errors-and-extension-boundary"></a>

## エラーと拡張の境界

同期例外とPromiseの拒否を両方捕捉し、定義された条件には`code`を使います。通常Promiseを返すメソッドも、操作権限の検証や引数の分割代入で同期例外を投げる場合があります。検証エラーやブラウザのネイティブエラーもあり、すべてが公開のエラークラスとは限りません。

| 契約 | 項目／解釈 |
| --- | --- |
| アプリケーションエラー | `applicationErrorCodes.destroyed`: `APP_DESTROYED`、`cleanupFailed`: `APP_CLEANUP_FAILED` |
| `SemanticError` | `code`, `committed`, `details`, 任意の`cause`。確定済み変更は後の後処理失敗でも残る |
| `ExtensionError` | `code`, `committed`, `details`, 任意の`cause`。コミット後のコールバック失敗は公開を取り消さない |
| `RenderingError` | `code`, 任意の`cause`。一般的な`committed`項目はない |
| 入力振り分けの失敗 | `InputDispatchError`の`code`／`details`に完了・キャンセル・後処理を記録。load失敗でもエントリーが存在する場合がある |
| プラグインの失敗 | `PluginError`の`code`, `details`, 任意の`cause`。依存・ライフサイクル条件は開発ガイド参照 |

アプリケーションの後処理失敗は集約エラーで、`errors`に元の原因、`details.failures`に不変の文脈付き要約を保持します。アプリケーションは終端状態のままです。保持済みの操作や進行中の失敗を、すべてアプリケーションエラーに置き換えるわけではありません。未対応入力やハンドラー競合は`ExtensionError`のコードを保つことがあります。

`PluginError`と`InputDispatchError`はルートからエクスポートしません。存在しないexportをimportせず、項目を確認してください。公開モジュールは`SemanticError`、`ExtensionError`、`RenderingError`、それぞれの`semanticErrorCodes`、`extensionErrorCodes`、`renderingErrorCodes`、および`applicationErrorCodes`をエクスポートします。

プラグインのsetup・後処理からの同期的なアプリケーションライフサイクル呼び出しは`PLUGIN_LIFECYCLE_REENTRANT`で拒否します。それらのコールバックでアプリケーション自身のライフサイクルをawaitしないでください。非同期の自己待機は一般に検出できません。

<a id="other-public-exports"></a>

### その他の公開エクスポート

| エクスポート | 用途 |
| --- | --- |
| `builtins` | 公式`tilia-*`の遅延カタログ。アプリカタログの規則は開発ガイド参照 |
| `gpxDomainKey`, `photoDomainKey` | 共有の型付き識別子。オブジェクトの同一性で比較 |
| `defineDomainKey({ id })` | 識別子を定義。アプリケーションのドメインファサードを作るものではない |
| `defineServiceKey({ id, validate = null, createFacade })` | サービス契約を定義。`createFacade`は必須 |
| `statusServiceKey`, `panelServiceKey`, `gpxQueryServiceKey` | プラグイン向け共有サービス契約 |
| `gpxSymbolSetKey` | 任意のGPX図柄セット用サービス。同期の `getSet()` が不変のJSON文字列を返す。[契約と例](PLUGIN-OPERATIONS.ja.md#gpx-symbol-set) |
| `cloneAndFreezePlainData(value, path = "snapshot")` | `null`、`undefined`、文字列、真偽値、有限数、配列、プレーンオブジェクトを複製し不変化。Date、Blob、Mapなどは拒否 |

型付きIDは小文字の英数字をハイフンで区切ります。同じIDで別々に作ったキーは別の識別子です。提供側と利用側で契約キーを共有してください。プレーンデータのスナップショットには循環参照を含められません。

プラグイン専用のサービス、入力、背景地図、UI提供、表示の登録は[プラグイン開発](PLUGIN-OPERATIONS.ja.md)、オプションは[プラグインガイド](PLUGINS.ja.md)に記載しています。`app.services`や`app.inputs`のようなホストメソッドではありません。内部ストア、レジストリー、Scopeコントローラー、基盤生成関数は公開アプリケーションAPIのエクスポートではありません。深いパスからのimportをJavaScriptのセキュリティ境界にはできません。

第三者IDは固定`plugins/<id>/loader.js`から探索します。`src/`と`plugins/`は同じ親に配置し、探索先は設定できません。ページURL・base URLには依存せず、非標準配置には直接定義か明示カタログを使います。[開発ガイド](PLUGIN-OPERATIONS.ja.md)を参照してください。
