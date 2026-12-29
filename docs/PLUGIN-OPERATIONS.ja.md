[English](PLUGIN-OPERATIONS.md)

<a id="developing-tilia-plugins"></a>

# Tiliaプラグインの開発

Tiliaプラグインは、データ形式、地図表示、入力ハンドラー、UI、ツールをアプリケーションに追加します。依存関係を宣言し、`setup(context, options)`を実装します。ランタイムは依存プラグインをインストールし、操作権限を保護するPluginContextを渡して、リソースの寿命を管理します。

このガイドでは、現在の仕組みに沿ったプラグインの作成と組み込みを説明します。利用できるプラグインとアプリケーション側の設定は[プラグインガイド](PLUGINS.ja.md)を参照してください。

所有する入力surface、仲裁、consume／decline判定、renderer interaction、Leaflet購読との違いは[公開インタラクション契約](INTERACTIONS.ja.md)を参照してください。

<a id="1-write-a-small-plugin"></a>

## 1. 小さなプラグインを作る

次の例は、地図をクリックした座標を組み込みのステータスサービスに表示します。自分のチェックアウトで`plugins/x-click-status/loader.js`として保存してください。

```js
import { statusServiceKey } from "../../src/index.js";

export default {
  id: "x-click-status",
  requires: ["tilia-status"],
  setup(context, options = {}) {
    const status = context.services.require(statusServiceKey);
    const prefix = options.prefix ?? "Clicked";

    context.map.listen("click", ({ latlng }) => {
      if (!latlng) return;
      status.set(`${prefix}: ${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}`);
    });
  },
};
```

このモジュールは作成するための例で、同梱プラグインではありません。`requires`により、セットアップ前に`tilia-status`がインストールされます。`context.map.listen`はリスナーを所有し、コールバックの操作権限を保護します。プラグイン削除時にはリスナーも自動的に取り除かれるため、この例では追加の後処理を返す必要はありません。

購読するのはMapまで届いたclickだけで、消費済みのobject clickは届かない場合があります。Hostのinteractionを消費せず、標準の背景選択解除も止めません。setup中も即座に有効になるため、正常インストール後にだけ開始する場合は`lifecycle.afterCommit`を使います。callbackエラーと非同期作業はプラグイン側で処理してください。[HostとLeafletの違い](INTERACTIONS.ja.md#host-versus-leaflet)を参照してください。

プラグインIDは小文字のkebab-caseを使います。`tilia-`名前空間はカタログの組み込みプラグイン用です。独自プラグインには`acme-overlay`や`x-click-status`のようなベンダーまたは実験用の接頭辞を付けてください。

<a id="2-install-the-plugin"></a>

## 2. プラグインをインストールする

### 固定ディレクトリ規約でIDから導入する

第三者プラグインを`plugins/<id>/loader.js`へ配置し、ディレクトリ名と一致する`id`を持つ定義をdefault exportします。`src/builtins.js`への登録は不要であり、第三者プラグインをそこへ追加してはいけません。

アプリケーション起動時に導入する場合：

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [["x-click-status", { prefix: "Position" }]],
});
await app.ready;
```

別の方法として、起動後に導入する場合は次のようにします。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [],
});
await app.ready;
await app.use("x-click-status", { prefix: "Position" });
```

`tilia-*`以外のIDは第三者IDです。`x-`は実験用の意味で、`company-`等のベンダー接頭辞も同じ扱いです。既存のlower-kebab-caseと接頭辞の検証は維持します。

配布構造は`src/`と`plugins/`が同じ親にある固定配置です。探索はTilia自身のモジュールURLを基準とし、ページ、そのbase URL、呼び出し側モジュールには依存しません。Tilia全体をURLのサブパスへ配置しても設定不要です。プラグインディレクトリは変更できず、代替ディレクトリへの探索もありません。別の配置には直接importした定義か明示的なアプリカタログを使います。プラグイン内のimportは通常のES module規則で解決され、Tiliaは書き換えません。

要求された外部loaderと未知の外部依存先をimportしてメタデータを取得します。importはJavaScriptを評価しますがsetupは呼びません。必要な全依存メタデータを検証し、循環を確認してから、新たに必要なsetupを開始します。その後のScope所有、commit、rollback、削除は既存ランタイムに従います。モジュール評価の任意の副作用はrollbackできません。未使用ディレクトリは起動時に走査・importしません。

不正IDと未知の`tilia-*`はディレクトリimport前に拒否します。loader失敗はURLとcause付きの`PLUGIN_RESOLUTION_FAILED`、default export不正やID不一致は`PLUGIN_IMPLEMENTATION_INVALID`です。依存探索の失敗には依存経路を含めます。失敗後の再要求は可能ですが、native module cacheにより再取得できるとは限りません。破棄は保留中importを待たず、遅延完了後の登録・setupを防ぎます。

<a id="import-a-definition-directly"></a>

### 定義を直接importする

例のモジュールを作成した後、リポジトリのルートにあるページから次のように利用します。

```js
import { createDefaultTiliaApp } from "./src/index.js";
import clickStatus from "./plugins/x-click-status/loader.js";

const app = createDefaultTiliaApp("map", {
  plugins: [[clickStatus, { prefix: "Position" }]],
});
await app.ready;
```

LeafletのCSS、import map、高さを持つコンテナーは[README](../README.ja.md#basic-usage)の設定を使います。依存する組み込みのステータスは標準カタログに含まれます。

起動後に`await app.use(clickStatus, options)`で定義をインストールすることもできます。起動時のプラグイン指定にはID文字列、`[definitionOrId, options]`、`{ plugin: definitionOrId, options }`を使えます。文字列は`pluginOptions[id]`を参照し、配列・オブジェクト形式は自分のオプションを使います。このマップとのマージは行いません。

<a id="register-a-lazy-catalog-entry"></a>

### 遅延読み込み用のカタログに登録する

非標準の配置や明示的な遅延メタデータが必要な場合は、アプリ専用カタログを指定できます。公式カタログへの登録ではなく、任意の統合方法です。

```js
import { createDefaultTiliaApp, builtins } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  builtins: [
    ...builtins,
    {
      id: "x-click-status",
      requires: ["tilia-status"],
      load: () => import("./plugins/x-click-status/loader.js"),
    },
  ],
  plugins: [["x-click-status", { prefix: "Position" }]],
});
await app.ready;
```

`builtins`オプションはカタログ全体を指定するため、リポジトリの項目を残すには`...builtins`を含めます。`load()`は実装またはdefault実装を持つモジュールを返します。実装の`id`はメタデータと一致し、`setup`関数を持つ必要があります。公式`src/builtins.js`はTiliaの`tilia-*`だけを収録します。アプリカタログは第三者IDを含めてよく、ディレクトリ探索に優先します。

遅延インストールではカタログの`requires`が依存関係の基準です。直接渡した定義は自分の依存メタデータを持ちます。両方の形式で公開する場合は宣言を一致させてください。ディレクトリ探索した定義も自分の`requires`を使います。固定規約は旧`pluginUrls`／`pluginLoader`や移行用許可リストを復活させるものではありません。

<a id="dependencies-options-and-removal"></a>

### 依存関係、オプション、削除

依存プラグインは利用側より先にインストールされます。依存先の欠落や循環があると失敗します。自動インストールされる依存先のオプションは`{}`です。前提プラグインに設定が必要なら、利用側より先に明示的に指定・インストールします。

```js
await app.use("tilia-status", { position: "bottomright" });
await app.use(clickStatus, { prefix: "Position" });
```

有効なプラグインに`use`を呼んでも、既存のハンドルを返すだけで、セットアップの再実行やオプションの変更は行いません。インストールと削除はホスト側が管理します。

```js
const handle = await app.use(clickStatus);
await app.unuse(handle); // A plugin ID also works.
```

ハンドルは不透明な`{id}`で、サービスAPIではありません。`app.hasPlugin(id)`と`app.listPlugins()`で有効なプラグインを調べます。インストール・削除は直列化されます。前提プラグインより先に利用側を削除してください。利用側を削除しても依存先は自動削除されません。ドメインプロバイダーの削除は、エントリーや作成中のリースによっても阻止される場合があります。

<a id="3-understand-setup-and-plugincontext"></a>

## 3. setupとPluginContextを理解する

セットアップは同期・非同期のどちらでも構いません。受け取るのはアプリケーションやランタイムではなく`context`です。戻り値は次のいずれかにします。

- context所有のリソースだけで後処理を賄える場合は`undefined`。
- 後処理関数。
- `dispose`メソッドだけを持つオブジェクト。

後処理はPromiseを返せます。セットアップからサービスAPIを返さず、`context.services.provide`で登録してください。定義直下の`destroy`、`dispose`、`stylesheets`、`optionalRequires`には対応していません。

contextには次の操作機能があります。

| 機能 | 用途 |
| --- | --- |
| `plugin` | 不変のプラグイン識別情報（`id`） |
| `scope` | リソース所有、子の寿命、キャンセル、操作権限の保護 |
| `lifecycle` | セットアップ中に限る`afterCommit`コールバック登録 |
| `map` | 所有されるリスナー・レイヤー・コントロール・paneと地図操作 |
| `services` | 型付きサービスの提供、必須・任意取得、購読 |
| `inputs` | 入力ハンドラー登録、入力の振り分け、ハンドラーの検出状態の監視 |
| `domains`, `entries`, `selection` | 意味上のデータのプロバイダー、データ操作、現在の選択 |
| `renderers`, `rendering`, `presentation`, `interactions` | 描画の登録、表示状態、表示ハンドル、操作リソース |
| `contributions` | ツールバー、レイヤー行、ポップアップの提供 |
| `ui` | 割り当てられたUI領域とドロップ先 |
| `styles` | 共有スタイルシートのリース |
| `baseMaps` | 背景地図の定義の登録と選択 |
| `diagnostics` | `report(error)`によるプラグインエラーの報告 |

これらは操作権限を保護するファサードです。内部ストアを直接保持したり、別のレンダラーの非公開レイヤーにアクセスしたりしないでください。意味上のデータを読むクエリはスナップショットを返し、コマンドには所定のリビジョン検証が必要です。[意味上のデータと表示のAPI](API.ja.md#semantic-and-display-apis)を参照してください。

<a id="commit-and-setup-failure"></a>

### コミットとセットアップ失敗

レジストリーへの登録はセットアップ中に準備状態に置かれます。正常終了後、ランタイムは検証・コミットを行い、プラグインを有効な状態として公開します。セットアップやコミットが失敗すると、所有する作用は巻き戻されます。リスナーやDOMのマウントなどの物理的な作用はセットアップ中にも取得されるため、コミット前から所有者が必要です。

この境界はプラグイン単位です。利用側が失敗しても、既に成功した依存先は自動削除されません。所有者のない通信やページへの作用はランタイムでは巻き戻せません。

正常なインストール後に始める処理は、セットアップ中に`context.lifecycle.afterCommit(callback)`で登録します。コールバックは`void`を返す必要があります。戻されるハンドルの`cancel()`で未実行のコールバックを取り消せます。コールバックのエラーは報告されますが、確定済みのインストールは巻き戻しません。Promiseまたはthenableを返すと契約違反が報告され、その拒否も監視・報告されます。非同期処理は別途開始し、所有するScopeで追跡してください。

<a id="4-register-features-through-typed-capabilities"></a>

## 4. 型付きの操作機能で機能を登録する

<a id="services"></a>

### サービス

一つの契約モジュールからエクスポートしたキーを共有します。サービスキーは識別性を持つオブジェクトで、文字列検索ではありません。同じ`id`で別々に作ったキーは相互に置き換えられません。

たとえば独自の契約モジュールから次をエクスポートできます。

```js
import { defineServiceKey } from "../../src/index.js";

export const counterServiceKey = defineServiceKey({
  id: "acme-counter",
  validate: (value) => !!value && typeof value.getCount === "function",
  createFacade({ implementation, assertAvailable }) {
    return {
      getCount() {
        assertAvailable();
        return implementation.getCount();
      },
    };
  },
});
```

提供側と利用側は同じキーをimportします。提供側は`context.services.provide(counterServiceKey, implementation)`で登録し、利用側は`context.services.require(counterServiceKey)`で取得します。必須のサービスなら、提供側のプラグインIDを利用側の`requires`に宣言してください。公開操作ごとに`assertAvailable()`を呼び、いずれかの寿命が終了したら保持済みファサードも使えなくなるようにします。

任意の連携には`context.services.optional(key)`を使います。不在時は`null`を返します。利用可能状態の変化は`context.services.subscribe(key, listener)`で監視できます。保持したファサードは元のプロバイダーに属するため、提供側が変わったら再取得してください。購読も所有するcontextを通じて行い、同時に後処理されるようにします。

<a id="input-and-data"></a>

### 入力とデータ

入力ハンドラーは`context.inputs.register({ id, priority, discovery, recognize, handle })`で登録します。`discovery`は入力UI向けの拡張子・MIME型を記述し、`recognize(input)`が入力を引き受けるか決めます。引き受けた中で単独の最高優先度ハンドラーが処理します。同じ最高優先度の候補が複数あれば`INPUT_HANDLER_CONFLICT`で失敗します。

認識処理は同期的かつ副作用なしで行い、ファイル全体の解析、エントリーの作成、表示リソースの取得は行わず、入力を扱えるかを判定します。解析は選ばれたハンドラーで行います。検出用メタデータは入力コントロール用であり、個々のファイルが有効である証明ではありません。未対応入力によってプラグインを自動インストールすることはなく、利用可能なハンドラーはアプリケーション構成で決めます。

`handle({input, signal, scope})`には呼び出し単位の寿命が渡されます。非同期処理後、エントリーを作る前にキャンセルとプラグインの操作権限を確認してください。振り分けはハンドラーの結果とエラーを保持します。キャンセルされても、既に作成済みの意味上のエントリーが巻き戻されたとは限りません。実際の[GPXハンドラー](../src/plugins/input/gpx.js)と[JPEGハンドラー](../src/plugins/input/jpeg.js)を参照してください。

型付きドメインキーとコマンドでデータを作成・更新します。入力、ドメイン、レンダラー、UIは別の役割です。ドメインをインストールしてもファイル解析や描画は追加されません。レンダラーは`context.renderers`、UIは`context.contributions`で登録します。[プラグインの選択](PLUGINS.ja.md#choosing-plugins)でホストと提供側の組み合わせを確認してください。

<a id="map-ui-and-styles"></a>

### 地図、UI、スタイル

所有権を管理する次の地図操作を優先します。

| メソッド | 所有権／戻り値 |
| --- | --- |
| `map.listen(type, callback)` | 操作権限を保護するリスナー。`dispose()`ハンドルを返す |
| `map.attachLayer(layer, options)` | 所有されるレイヤーの取り付け。`dispose()`ハンドルを返す |
| `map.mountControl(control)` | 所有されるコントロールの取り付け。`dispose()`ハンドルを返す |
| `map.createPane({name, band})` | プラグイン表示用の非公開paneのリース |
| `map.getViewport()`, `fitBounds`, `panTo`, `setView`, `project`, `unproject` | 操作権限を保護する地図の読み取り・操作 |

地図リスナーのイベントは、Leafletの生イベントではなく、不変の投影データ（`type`、`latlng`、`layerPoint`、`containerPoint`）です。座標は`{lat, lng}`を使います。取り付け時に描画帯域やそのScopeが所有するpaneリースを指定でき、他の所有者のpaneリースは拒否されます。

同じband内では、Tiliaが管理する非公開paneと共有band paneの重なり順は、最初に作成された順序で決まります。後から作成されたpaneほど前面に表示されます。既存のpaneに対して追加のリースを取得しても、この順序は変わりません。非公開paneは最後のリースを解放するとDOMから外れますが、再取得すると、同じbandの他の管理対象paneに対して元の相対位置に再接続されます。

管理対象のpaneが再接続ではなく置き換えられる場合は、置き換え後のpaneに新たな作成順が割り当てられます。例えば、非公開paneの最後のリースを解放する際、そのpaneのDOMからの除去中に再取得すると、プラグインが同じ名前を指定しても新しいpaneに置き換わります。bandのz-index値は変わらず、公開APIには数値で指定する`order`オプションはありません。TiliaはLeaflet標準paneや外部所有のpaneを移動せず、その所有権も引き受けません。これらのpaneとz-indexが同じ場合、相対的な重なり順は保証しません。

`context.ui.mountSurface`は、マウント用コールバックに割り当てたコンテナーと子Scopeを渡します。リスナーや一時リソースはそのScopeで所有し、無関係なDOMを変更しないでください。レイヤー行、ポップアップ、ツールバー項目には専用の提供先ホストを使い、別プラグインのコンテナーの存在を仮定しないでください。Settings をアプリケーション全体の設定パネルに変更した際、エントリー設定用の `context.contributions.settings` は廃止しました。エントリー単位の操作はドメインのレイヤー行に配置できます。独立した操作画面が必要な場合は、プラグイン独自のパネルやツールバー項目も利用できます。[PhotoのUI提供](../src/plugins/ui/photo.js)は、提供側とホストの寿命の組み合わせを示します。

スタイルシートは`context.styles.use({id, href})`で読み込みます。同梱素材には`new URL("./styles.css", import.meta.url).href`のような絶対URLを使います。リースは`ready`と`release()`を公開します。同じ定義は最後の解放までスタイルシートを共有し、同じIDで競合する定義は拒否されます。CSSの読み込み成功が処理に必要な場合だけ`ready`を待ってください。

背景地図の提供は`context.baseMaps.register`を使います。`app.baseMaps`はありません。`context.map.advancedLeafletMap()`は地図を借用するアクセスであり、Mapや他のレンダラーのレイヤーの所有権は得られません。プラグインの作用には所有されるハンドルを優先してください。

<a id="layers-row-adapters"></a>

### Layers の行アダプター

行アダプターは `context.contributions.layers.register(domainKey, { mount })` で登録します。Layers がエントリーカード、表示チェックボックス、削除ボタン、マウントの寿命を管理します。アダプターは渡された領域にドメイン固有の内容を描画します。従来のマウント引数は、本文用の `container`、現在のマウント用の `scope`、マウント時点の `entry`、エントリーを削除せず現在の行を取り下げる `withdraw()` です。

| 任意のマウント引数 | 用途 |
| --- | --- |
| `header` | エントリー名やアダプターが提供する操作を配置する見出し用の DOM 要素。詳細は `container` に配置します。 |
| `leading` | ホストの表示チェックボックスより前にある DOM 要素。必要に応じてエントリーの開閉ボタンを置きます。 |
| `getViewStateScope()` | 現在のエントリーとアダプター登録の組に対応する、ホスト所有の UI 状態用 Scope を返します。有効なマウントから呼び出します。マウント、エントリー、登録のいずれかが失効していれば例外になります。 |
| `setExpansionHandler(handler)` | **Expand all** と **Collapse all** に応じて呼び出す同期コールバック `(expanded: boolean) => void` を、現在のマウントに登録・置換します。祖先が閉じている枝も含め、行内の対応する枝をすべて更新します。開閉できる内容がない場合は `null` を渡します。戻り値は `undefined` です。 |

マウント Scope は現在の行の取り下げ、パネルの閉鎖、アダプター登録の終了で閉じます。DOM、イベントリスナー、プレビューはその寿命に従って管理します。Layers は要求されたときに View State Scope を作成し、同じエントリーとアダプター登録の組にはパネルの再マウント後も同じ Scope を返します。再マウントを越えて保持する UI 状態と、その後始末に使います。Layers はエントリーの削除・一括削除、アダプター登録の終了、Layers のアンインストール時にこの Scope を終了します。一括開閉ハンドラーは現在のマウントに属し、マウント終了時に解除されます。

従来のマウント引数だけを使うアダプターも引き続き利用できます。一括ハンドラー未登録の行とフォールバック行は一括開閉の対象外です。共通の開閉ボタンを描画するヘルパーは内部実装です。

<a id="5-own-resources-with-scope"></a>

## 5. Scopeでリソースを所有する

各プラグインにはランタイム所有のルートScopeがあります。短い処理、パネルのセッション、エントリーに結び付く表示には子Scopeを作ります。子Scopeは`dispose()`を持ちます。プラグインのルートはプラグインコードではなくランタイムが終了させます。

| Scope API | 用途 |
| --- | --- |
| `signal` | Scope終了時のキャンセル通知 |
| `alive` | ローカルの所有状態。アプリケーションの操作権限全体を示すものではない |
| `assertAlive()` | 所有権またはアプリケーションの操作権限終了後の処理を拒否する |
| `guard(callback)` | 操作権限終了後のコールバックを何もしない処理にする |
| `child({label})` | 入れ子の寿命を作る |
| `defer(disposer, {label, retry})` | 取得前にリソースの後処理を登録する |
| `track(promise, {label, await, cancel})` | 非同期処理を監視し、必要に応じて終了時に待機・キャンセルする |

contextが管理しないリソースは、取得時の参照を使う後処理を直接登録します。

```js
const job = context.scope.child({ label: "delayed-status" });
let timer;
job.defer(() => clearTimeout(timer), {
  label: "status-timer", retry: "safe",
});
timer = setTimeout(job.guard(() => status.set("Ready")), 1000);
```

このセットアップ断片では、最初の例と同じ方法で`status`を取得済みとします。子は親とともに終了しますが、処理が終われば先に破棄できます。取得前に後処理を予約しておくことで、取得中の例外や再入的な終了に対応できます。

破棄処理は取得済みの`dispose`、`unsubscribe`、`release`、タイマーID、DOM参照を使います。後処理中はcontextの通常操作が既に拒否される場合があります。古いリソースの後処理のために、新しいリソースを検索・取得しないでください。

再試行方針の標準は`"never"`です。途中まで実行された失敗処理を繰り返しても安全な場合だけ、`retry: "safe"`を指定してください。成功済みの破棄記録は再実行されません。内部のScope診断は、その時点で保持している子Scopeと後処理記録を数えます。正常に終了した子Scopeと後処理は集計から外れ、失敗した記録は診断と対象となる再試行のために保持されます。後処理は最初の例外で停止せず、独立した記録を続行して失敗を報告します。

<a id="6-handle-asynchronous-work"></a>

## 6. 非同期処理を扱う

子Scopeのsignalをキャンセルに使い、各`await`の後に操作権限を再確認します。入口をguardで保護した非同期コールバックも、再開後の確認が必要です。`scope.alive`だけでは不十分です。後処理のためプロバイダーのScopeが物理的に残っていても、アプリケーションの終了が操作を禁止することがあります。

次のセットアップ断片は、ホスト指定のHTTP/HTTPSリクエストをコミット後にだけ開始し、取得済みのステータスサービスで応答を表示します。

```js
context.lifecycle.afterCommit(() => {
  const job = context.scope.child({ label: "status-request" });
  const work = (async () => {
    try {
      const response = await fetch(options.url, { signal: job.signal });
      job.assertAlive();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      job.assertAlive();
      status.set(text);
    } catch (error) {
      if (!job.signal.aborted) context.diagnostics.report(error);
    } finally {
      await job.dispose();
    }
  })();
  context.scope.track(work, { label: "status-request", await: false });
});
```

プラグインのセットアップで`options.url`を渡して検証してください。`afterCommit`コールバックはvoidを返し、Promiseは別途追跡します。追跡は完了を監視するもので、任意の処理をキャンセル可能にするものではありません。

`track`の標準は`await: false`です。所有リソースを安全に解放する前に完了が必須の処理だけに`await: true`を使います。任意の`cancel`コールバックは同期的に完了する必要があります。同じ後処理の完了を待つタスクを、その後処理自身が待つ構成にしないでください。

abortは操作許可の終了とキャンセル要求を示し、物理的な解放の完了は保証しません。必要なリソース準備や破棄処理の引き継ぎは待機しますが、単純な解析や分離を認められた取得処理に一律の待機障壁は設けません。遅れた成功で作用を再作成してはいけません。終了処理が先に進んでいても、遅れた失敗は引き続き追跡されます。

<a id="7-removal-failure-and-application-destruction"></a>

## 7. 削除、失敗、アプリケーションの破棄

<a id="cleanup-order"></a>

### 後処理の順序

Scope終了時はまずツリー全体の権限を取り消し、signalをabortします。その後、タスクのキャンセル、明示的に待機する処理の完了待ち、作成順の逆順での子の終了、setupが返した後処理、登録順の逆順でのローカル記録の破棄を行います。

終了処理の完了Promiseはabort通知前に予約されます。同じ親の終了から始まった子の終了は、重複して開始せず、既存処理の完了を待ちます。以前失敗した子の後処理には、親の後処理中に既存の安全な再試行を行う場合があります。通常の終了の繰り返しは同じ結果を保ち、明示的な安全な再試行は別操作です。破棄処理が自分のScopeの終了完了を待ってはいけません。

セットアップや後処理から、非同期の再開後も含め、アプリケーション／ランタイムの`use`、`unuse`、`destroy`を呼ばないでください。識別可能な同期呼び出しは`PLUGIN_LIFECYCLE_REENTRANT`で拒否します。非同期の自己待機は一般に検出できないため、設計段階で避ける必要があります。

<a id="failed-installation-or-removal"></a>

### インストールや削除の失敗

すべてのエラーをキャンセル扱いせず、`code`、`cause`、関連する詳細を確認します。主なコードは次のとおりです。

| コード | 意味 |
| --- | --- |
| `PLUGIN_UNKNOWN` | 要求したIDの登録メタデータがない |
| `PLUGIN_DEPENDENCY_MISSING`, `PLUGIN_DEPENDENCY_CYCLE` | 依存関係の計画に失敗 |
| `PLUGIN_RESOLUTION_FAILED`, `PLUGIN_IMPLEMENTATION_INVALID` | 読み込みに失敗、または実装が不正 |
| `PLUGIN_SETUP_FAILED`, `PLUGIN_COMMIT_FAILED` | セットアップまたは準備した登録のコミットに失敗 |
| `PLUGIN_HAS_DEPENDENTS` | 有効な利用側が削除を阻止している |
| `PLUGIN_TEARDOWN_FAILED`, `PLUGIN_QUARANTINED` | 後処理が未完了、またはIDをインストールできない |

保護された拡張と意味上のデータ操作には、それぞれ専用のエラーがあります。プロバイダーのリースが残る場合、ドメイン削除の事前検証は終了処理前に拒否できます。後処理失敗でIDが隔離されると、`use`で黙って置き換えることはできません。アプリケーションが動作中なら、再度の`unuse(id)`で既存の再試行可能な残余処理を試せます。ただし成功済み記録は再実行せず、回復も保証しません。内部ヘルパーから公開の再試行・reset・診断APIを想定しないでください。

<a id="whole-application-destruction"></a>

### アプリケーション全体の破棄

ホストは`await app.destroy()`を呼びます。アプリケーションは直ちに利用不可となり、処理中の作業がabortされます。各エントリーの正確なプロバイダーと必須依存先を保持しながらエントリーを削除します。失敗しても独立した後処理は続行し、未解決の所有関係で阻止されたプロバイダーを強制解放しません。所有するLeaflet Mapは最後に取り除きます。

破棄は終端操作です。ホストから繰り返し呼ばれた`destroy()`は、拒否を含めて同じ完了Promiseを共有し、失敗した後処理を自動的に再試行しません。`APP_CLEANUP_FAILED`は元の失敗を保持します。成功後は残ったコンテナーに新しいアプリケーションを作れますが、後処理失敗時は即座の再利用を保証しません。[アプリケーションAPI](API.ja.md#construction-and-ownership)を参照してください。

借用したMapを自分で取り除かないでください。Mapに付随する作用は地図とともに終了し、無関係なページのタイマーやリスナーはその所有者の責任です。Leafletのページ全体の共有基盤はプラグイン所有のハンドラーと区別します。新たな公開の回復APIや特権的な後処理APIは提供しません。

<a id="8-choose-the-right-product-lifetime"></a>

## 8. 機能に適した寿命を選ぶ

エントリーの表示状態、一時的な表示抑制、意味上のデータ、編集セッションには異なる寿命があります。すべてをレンダラーの一部と扱わず、作用に合うScopeを選びます。

- **エントリーに結び付く表示：** 距離標プラグインは`context.entries.bindPresentationLifetime(entryId, {scope})`を使います。論理的な削除で同期的に表示を撤去し、最後の削除通知より前に後処理の完了を待ちます。
- **独立した編集セッション：** GPX エディタ は対応済みの GPX 文書全体から独立した下書きを作ります。元の変更・削除やレンダラー削除では、編集やSave Copyは終了しません。Cancelは下書きを捨てて一時的な抑制を解放し、元データを復元しません。アプリケーション／エディタの破棄はセッションを終了します。
- **一時的な抑制：** エディタの抑制は永続的なエントリー／トラックの表示設定とは別です。ユーザー設定を書き換えずに解放してください。
- **外部由来の操作ヘルパー：** 現エディタには限定的に認めた配置の例外があります。他のプラグインにヘルパー内部の所有権や通常の保護されたリソースモデルを迂回する権限を与えるものではありません。[アーキテクチャ（英語）](ARCHITECTURE.md#ui-overlays-and-session-state)を参照してください。

一例として、同梱のサードパーティプラグインx-gpx-editorは、同梱したポリラインライブラリを所有する複合リソースとして扱い、ライブラリの公開された終了・削除メソッドを使用します。後処理が部分的に失敗した場合、安全に再試行できるとは限らないため、この統合ではこれらの操作を再試行不可として扱い、独立した後処理を続行して、残存する失敗を報告します。復旧のためにvendorライブラリの非公開内部を調べたり、Leafletのグローバルな状態を変更したりすることはありません。

<a id="9-verify-your-plugin"></a>

## 9. プラグインを検証する

インストール、削除、再インストールを試し、リスナー、DOM、スタイル、タイマー、リクエストが蓄積しないことを確認します。リソース取得後にセットアップを失敗させ、後処理を確認してください。非同期処理中にパネルを閉じる、エントリーを削除する、アプリケーションを破棄する操作を試し、その後で処理を完了させ、新しい作用が追加されないことを確認します。

必須プロバイダーは、自分のプラグインが有効な間は依存先削除が阻止されることを確認します。任意プロバイダーは、不在や置き換え後に古いファサードを使い続けないことを確認してください。後処理が失敗し得る場合は、独立した処理が続行され、再試行が明示的に安全と宣言した箇所に限られることを検証します。

テストとサーバーのコマンドは[開発手順](DEVELOPMENT.ja.md)を参照してください。[ランタイムテスト](../tests/plugin-runtime.test.js)、[Scopeテスト](../tests/ownership-scope.test.js)、[contextテスト](../tests/plugin-context.test.js)には現契約の検証例があります。その内部テスト用ファクトリーは、公開アプリケーション生成方法の代替ではありません。

<a id="gpx-symbol-set"></a>

## GPX図柄セット v1

[付録　GPX地点記号の英名と日本語用途](GPX-SYMBOLS.ja.md)

この任意サービスで、標準辞書にある310種類のGPX地点記号の図柄を差し替えられます。地図のWaypointピンとRoute Pointの立て札、両地点のLayers表示、ポップアップ、編集一覧、記号選択の候補、編集ダイアログの `Symbol` 入力欄のプレビューで同じ図柄を使います。Track Pointのポップアップでは従来どおり記号をテキストで表示します。

外部セットで図柄が欠落または不正な場合は、該当する記号の標準図柄を使います。提供者を解除すると標準図柄に戻ります。GPXの `sym` が未設定または未知の場合は、表示専用の既定旗を使います。図柄の変更は表示だけに適用され、GPXの値、正規化、保存内容、選択、編集履歴には影響しません。

アプリと同じ公開入口からキーを読み込みます。次の例は既存の app にキャンプ場の単色図案と橋の2色図案を提供します。

```js
import { gpxSymbolSetKey } from "/src/index.js";

const json = JSON.stringify({
  version: 1, id: "outdoors", name: "Outdoors", author: "Example", license: "MIT",
  icons: [{
    id: "campground", color: "#137458",
    paths: [
      { d: "M2 20L12 4L22 20Z", strokeWidth: 2 },
      { d: "M9 19L12 13L15 19Z", fill: true },
    ],
  }, {
    id: "bridge", color: "#425268",
    paths: [
      { d: "M2 10H22M3 18Q12 4 21 18", strokeWidth: 2.2 },
      { d: "M3 21H21", strokeWidth: 2, color: "#0088AC" },
    ],
  }],
});

await app.use({
  id: "x-outdoors",
  setup(context) {
    context.services.provide(gpxSymbolSetKey, { getSet: () => json });
  },
});
// await app.unuse("x-outdoors");
```

- アプリごとに外部提供者は最大1件。標準セットは登録枠を使いません。提供期間中は同期の getSet() で同一のJSON文字列を返します。交換時は解除して再登録します。購読通知は可用性の変化のみです。
- Promise は成功・失敗を問わず無効です。表示側は結果を待たずに標準図柄へ戻り、拒否を処理します。図柄セットの診断は、同一アプリでの1回の登録につき、購読者数にかかわらず最大1回です。再登録時は改めて診断します。
- JSONはUTF-8で256 KiB以下。上記の全フィールドが必須です。セットIDと記号IDは半角英数字・ハイフン・下線で1〜64文字。name、author、licenseは空白だけでない文字列で各256 UTF-16単位以内。icons は0〜310件です。取得例外、サイズ超過、JSONやヘッダーの不備、未対応の版では標準セットに戻ります。
- 記号には id、paths（1〜4件）、任意の color を指定します。310件は未登録IDや重複を含む配列全体の上限です。未登録IDは無視します。重複IDは全出現分を無効とし、欠落や不正がある記号はそのIDの標準図案に戻します。1パスでも不正なら記号全体を戻し、ほかの有効な記号は適用します。
- 各パスは d、任意の fill（真偽値、既定false）、strokeWidth（0は線なしで既定、または0.5〜4）、color を持ちます。塗りか線の少なくとも一方が必須です。標準パスを一式置換し、透明な24×24の領域に配列順に重ねます。線端と結合は丸です。追加属性、SVG文書、HTML、URL、CSSは使えません。
- 色は半角の `#RRGGBB` のみで、16進数字の大小は問いません。パスの色を優先し、省略時は記号全体の色、これも省略時は同一IDの標準図案の基本色を使います。標準パスの個別色は継承しません。明示した不正な値（null など）は省略扱いになりません。同じパスの線と塗りは同色です。異なる色の縁には別パスを使用します。
- 既存の単色JSONも有効です。すべての既知のIDで配色と形を変更できます。例えば `flag-red` を青で描いても正式名・検索名・GPX値は変わりません。提供者が名称との整合性と背景上の視認性を確認してください。強制配色ではシステム色のシルエットを使用します。外部セットで語彙の追加や既定旗の置換はできません。
- d は印字可能ASCIIで最大1024文字、最大128命令。M/mで始め、M L H V C S Q T A Z（小文字の相対表記も可）の命令文字を毎回記述し、移動と閉鎖以外の命令を含めます。数値は通常の十進表記で空白区切り（符号の直前は省略可）。カンマ・指数・暗黙の反復は不可。端点と制御点は相対変換・反射後も0〜24。弧の半径は0〜24、回転は±360度、フラグは0か1です。
- 検証対象は図形データです。実行するプラグインは信頼できるものを選びます。

分類と検索で絞り込んだ場合も、候補は下表と同じ[GPSBabel 固定原表の順序](GPX-SYMBOLS.ja.md)で表示します。初期24種の優先表示は廃止しました。

標準の航路標識（Navaid）は名称の最初の色を上、次の色を下に配置します。白は不透明で、濃紺の輪郭は境界を示します。これはTiliaの表示規則です。実航海や地域別のIALA標識の判定には使用できません。外部セットはこの配色も変更できます。

| GPX名 | 記号ID | 標準図案の基本色 |
|---|---|---|
| ATV | `atv` | #33475B |
| Airport | `airport` | #245786 |
| Amusement Park | `amusement-park` | #7051A4 |
| Anchor | `anchor` | #007EA6 |
| Anchor Prohibited | `anchor-prohibited` | #C33629 |
| Animal Tracks | `animal-tracks` | #8C5637 |
| Asian Food | `asian-food` | #B45016 |
| Bait and Tackle | `bait-and-tackle` | #197452 |
| Ball Park | `ball-park` | #197452 |
| Bank | `bank` | #33475B |
| Bank, Euro | `bank-euro` | #33475B |
| Bank, Pound | `bank-pound` | #33475B |
| Bank, Yen | `bank-yen` | #33475B |
| Bar | `bar` | #B45016 |
| Beach | `beach` | #007EA6 |
| Beacon | `beacon` | #007EA6 |
| Bell | `bell` | #007EA6 |
| Big Game | `big-game` | #8C5637 |
| Bike Trail | `bike-trail` | #1864BD |
| Blind | `blind` | #197452 |
| Block, Blue | `block-blue` | #1864BD |
| Block, Green | `block-green` | #008564 |
| Block, Red | `block-red` | #CC3942 |
| Blood Trail | `blood-trail` | #C33629 |
| Boat Ramp | `boat-ramp` | #007EA6 |
| Border Crossing (Port Of Entry) | `border-crossing-port-of-entry` | #1864BD |
| Bottom Conditions | `bottom-conditions` | #007EA6 |
| Bowling | `bowling` | #197452 |
| Bridge | `bridge` | #33475B |
| Building | `building` | #33475B |
| Buoy, White | `buoy-white` | #FFFFFF |
| Campground | `campground` | #197452 |
| Car | `car` | #1864BD |
| Car Rental | `car-rental` | #1864BD |
| Car Repair | `car-repair` | #33475B |
| Cemetery | `cemetery` | #33475B |
| Church | `church` | #33475B |
| Circle with X | `circle-with-x` | #33475B |
| Circle, Blue | `circle-blue` | #1864BD |
| Circle, Green | `circle-green` | #008564 |
| Circle, Red | `circle-red` | #CC3942 |
| City (Capitol) | `city-capitol` | #7051A4 |
| City (Large) | `city-large` | #33475B |
| City (Medium) | `city-medium` | #33475B |
| City (Small) | `city-small` | #33475B |
| City Hall | `city-hall` | #7051A4 |
| Civil | `civil` | #7051A4 |
| Coast Guard | `coast-guard` | #007EA6 |
| Contact, Afro | `contact-afro` | #7051A4 |
| Contact, Alien | `contact-alien` | #7051A4 |
| Contact, Ball Cap | `contact-ball-cap` | #7051A4 |
| Contact, Big Ears | `contact-big-ears` | #7051A4 |
| Contact, Biker | `contact-biker` | #7051A4 |
| Contact, Blonde | `contact-blonde` | #A66900 |
| Contact, Bug | `contact-bug` | #7051A4 |
| Contact, Cat | `contact-cat` | #7051A4 |
| Contact, Clown | `contact-clown` | #7051A4 |
| Contact, Dog | `contact-dog` | #7051A4 |
| Contact, Dreadlocks | `contact-dreadlocks` | #7051A4 |
| Contact, Female1 | `contact-female1` | #7051A4 |
| Contact, Female2 | `contact-female2` | #7051A4 |
| Contact, Female3 | `contact-female3` | #7051A4 |
| Contact, Glasses | `contact-glasses` | #7051A4 |
| Contact, Goatee | `contact-goatee` | #7051A4 |
| Contact, Kung-Fu | `contact-kung-fu` | #7051A4 |
| Contact, Panda | `contact-panda` | #7051A4 |
| Contact, Pig | `contact-pig` | #7051A4 |
| Contact, Pirate | `contact-pirate` | #7051A4 |
| Contact, Ranger | `contact-ranger` | #7051A4 |
| Contact, Smiley | `contact-smiley` | #7051A4 |
| Contact, Spike | `contact-spike` | #7051A4 |
| Contact, Sumo | `contact-sumo` | #7051A4 |
| Controlled Area | `controlled-area` | #A66900 |
| Convenience Store | `convenience-store` | #B45016 |
| Cover | `cover` | #197452 |
| Covey | `covey` | #8C5637 |
| Crossing | `crossing` | #33475B |
| Dam | `dam` | #007EA6 |
| Danger Area | `danger-area` | #C33629 |
| Deli | `deli` | #B45016 |
| Department Store | `department-store` | #B45016 |
| Diamond, Blue | `diamond-blue` | #1864BD |
| Diamond, Green | `diamond-green` | #008564 |
| Diamond, Red | `diamond-red` | #CC3942 |
| Diver Down Flag 1 | `diver-down-flag-1` | #C33629 |
| Diver Down Flag 2 | `diver-down-flag-2` | #245786 |
| Dock | `dock` | #007EA6 |
| Dog Pointing | `dog-pointing` | #8C5637 |
| Dog Running | `dog-running` | #8C5637 |
| Dog Sitting | `dog-sitting` | #8C5637 |
| Dog Treed | `dog-treed` | #8C5637 |
| Dog Unknown | `dog-unknown` | #8C5637 |
| Dot, White | `dot-white` | #FFFFFF |
| Drinking Water | `drinking-water` | #007EA6 |
| Dropoff | `dropoff` | #007EA6 |
| Elevation point | `elevation-point` | #8C5637 |
| Event Cache | `event-cache` | #8C5637 |
| Exit | `exit` | #1864BD |
| Exit without services | `exit-without-services` | #33475B |
| Fast Food | `fast-food` | #B45016 |
| Favorite | `favorite` | #CC3942 |
| Ferry | `ferry` | #007EA6 |
| First approach fix | `first-approach-fix` | #245786 |
| Fishing Area | `fishing-area` | #007EA6 |
| Fishing Hot Spot Facility | `fishing-hot-spot-facility` | #007EA6 |
| Fitness Center | `fitness-center` | #197452 |
| Flag | `flag` | #33475B |
| Flag, Blue | `flag-blue` | #1864BD |
| Flag, Green | `flag-green` | #008564 |
| Flag, Red | `flag-red` | #CC3942 |
| Food Source | `food-source` | #B45016 |
| Forest | `forest` | #197452 |
| Funicular | `funicular` | #1864BD |
| Furbearer | `furbearer` | #8C5637 |
| Gambling/casino | `gambling-casino` | #7051A4 |
| Gas Station | `gas-station` | #33475B |
| Geocache | `geocache` | #8C5637 |
| Geocache Found | `geocache-found` | #197452 |
| Geographic place name, Man-made | `geographic-place-name-man-made` | #33475B |
| Geographic place name, land | `geographic-place-name-land` | #8C5637 |
| Geographic place name, water | `geographic-place-name-water` | #007EA6 |
| Ghost Town | `ghost-town` | #8C5637 |
| Glider Area | `glider-area` | #245786 |
| Golf Course | `golf-course` | #197452 |
| Ground Transportation | `ground-transportation` | #1864BD |
| Heliport | `heliport` | #245786 |
| Horn | `horn` | #A66900 |
| Hospital, Euro | `hospital-euro` | #C33629 |
| Hotel | `hotel` | #7051A4 |
| House | `house` | #8C5637 |
| Hunting Area | `hunting-area` | #8C5637 |
| Ice Skating | `ice-skating` | #007EA6 |
| Information | `information` | #1864BD |
| Intersection | `intersection` | #33475B |
| Intl freeway hwy | `intl-freeway-hwy` | #1864BD |
| Intl national hwy | `intl-national-hwy` | #197452 |
| Italian food | `italian-food` | #B45016 |
| Large Ramp intersection | `large-ramp-intersection` | #1864BD |
| Large exit without services | `large-exit-without-services` | #33475B |
| Letter A, Blue | `letter-a-blue` | #1864BD |
| Letter A, Green | `letter-a-green` | #008564 |
| Letter A, Red | `letter-a-red` | #CC3942 |
| Letter B, Blue | `letter-b-blue` | #1864BD |
| Letter B, Green | `letter-b-green` | #008564 |
| Letter B, Red | `letter-b-red` | #CC3942 |
| Letter C, Blue | `letter-c-blue` | #1864BD |
| Letter C, Green | `letter-c-green` | #008564 |
| Letter C, Red | `letter-c-red` | #CC3942 |
| Letter D, Blue | `letter-d-blue` | #1864BD |
| Letter D, Green | `letter-d-green` | #008564 |
| Letter D, Red | `letter-d-red` | #CC3942 |
| Letterbox Cache | `letterbox-cache` | #8C5637 |
| Levee | `levee` | #007EA6 |
| Library | `library` | #7051A4 |
| Light | `light` | #A66900 |
| Live Theater | `live-theater` | #7051A4 |
| Localizer Outer Marker | `localizer-outer-marker` | #245786 |
| Locationless (Reverse) Cache | `locationless-reverse-cache` | #8C5637 |
| Lodge | `lodge` | #8C5637 |
| Lodging | `lodging` | #7051A4 |
| Man Overboard | `man-overboard` | #C33629 |
| Marina | `marina` | #007EA6 |
| Medical Facility | `medical-facility` | #C33629 |
| Micro-Cache | `micro-cache` | #8C5637 |
| Mile Marker | `mile-marker` | #33475B |
| Military | `military` | #33475B |
| Mine | `mine` | #8C5637 |
| Missed approach point | `missed-approach-point` | #245786 |
| Movie Theater | `movie-theater` | #7051A4 |
| Multi-Cache | `multi-cache` | #8C5637 |
| Museum | `museum` | #7051A4 |
| Navaid, Amber | `navaid-amber` | #A66900 |
| Navaid, Black | `navaid-black` | #182435 |
| Navaid, Blue | `navaid-blue` | #1864BD |
| Navaid, Green | `navaid-green` | #008564 |
| Navaid, Green/Red | `navaid-green-red` | #008564 |
| Navaid, Green/White | `navaid-green-white` | #008564 |
| Navaid, Orange | `navaid-orange` | #BE4C09 |
| Navaid, Red | `navaid-red` | #CC2941 |
| Navaid, Red/Green | `navaid-red-green` | #CC2941 |
| Navaid, Red/White | `navaid-red-white` | #CC2941 |
| Navaid, Violet | `navaid-violet` | #7051A4 |
| Navaid, White | `navaid-white` | #FFFFFF |
| Navaid, White/Green | `navaid-white-green` | #FFFFFF |
| Navaid, White/Red | `navaid-white-red` | #FFFFFF |
| Non-directional beacon | `non-directional-beacon` | #245786 |
| Null | `null` | #576B80 |
| Number 0, Blue | `number-0-blue` | #1864BD |
| Number 0, Green | `number-0-green` | #008564 |
| Number 0, Red | `number-0-red` | #CC3942 |
| Number 1, Blue | `number-1-blue` | #1864BD |
| Number 1, Green | `number-1-green` | #008564 |
| Number 1, Red | `number-1-red` | #CC3942 |
| Number 2, Blue | `number-2-blue` | #1864BD |
| Number 2, Green | `number-2-green` | #008564 |
| Number 2, Red | `number-2-red` | #CC3942 |
| Number 3, Blue | `number-3-blue` | #1864BD |
| Number 3, Green | `number-3-green` | #008564 |
| Number 3, Red | `number-3-red` | #CC3942 |
| Number 4, Blue | `number-4-blue` | #1864BD |
| Number 4, Green | `number-4-green` | #008564 |
| Number 4, Red | `number-4-red` | #CC3942 |
| Number 5, Blue | `number-5-blue` | #1864BD |
| Number 5, Green | `number-5-green` | #008564 |
| Number 5, Red | `number-5-red` | #CC3942 |
| Number 6, Blue | `number-6-blue` | #1864BD |
| Number 6, Green | `number-6-green` | #008564 |
| Number 6, Red | `number-6-red` | #CC3942 |
| Number 7, Blue | `number-7-blue` | #1864BD |
| Number 7, Green | `number-7-green` | #008564 |
| Number 7, Red | `number-7-red` | #CC3942 |
| Number 8, Blue | `number-8-blue` | #1864BD |
| Number 8, Green | `number-8-green` | #008564 |
| Number 8, Red | `number-8-red` | #CC3942 |
| Number 9, Blue | `number-9-blue` | #1864BD |
| Number 9, Green | `number-9-green` | #008564 |
| Number 9, Red | `number-9-red` | #CC3942 |
| Oil Field | `oil-field` | #33475B |
| Open 24 Hours | `open-24-hours` | #1864BD |
| Oval, Blue | `oval-blue` | #1864BD |
| Oval, Green | `oval-green` | #008564 |
| Oval, Red | `oval-red` | #CC3942 |
| Parachute Area | `parachute-area` | #245786 |
| Park | `park` | #197452 |
| Parking Area | `parking-area` | #1864BD |
| Parking, Euro | `parking-euro` | #1864BD |
| Parking, Euro Pay | `parking-euro-pay` | #245786 |
| Parking, Pay | `parking-pay` | #1864BD |
| Pharmacy | `pharmacy` | #008564 |
| Picnic Area | `picnic-area` | #197452 |
| Pin, Blue | `pin-blue` | #1864BD |
| Pin, Green | `pin-green` | #008564 |
| Pin, Red | `pin-red` | #CC3942 |
| Pizza | `pizza` | #B45016 |
| Police Station | `police-station` | #1864BD |
| Post Office | `post-office` | #B45016 |
| Private Field | `private-field` | #245786 |
| Puzzle Cache | `puzzle-cache` | #8C5637 |
| RV Park | `rv-park` | #197452 |
| Radio Beacon | `radio-beacon` | #245786 |
| Railway | `railway` | #245786 |
| Ramp intersection | `ramp-intersection` | #1864BD |
| Rectangle, Blue | `rectangle-blue` | #1864BD |
| Rectangle, Green | `rectangle-green` | #008564 |
| Rectangle, Red | `rectangle-red` | #CC3942 |
| Reef | `reef` | #007EA6 |
| Residence | `residence` | #7051A4 |
| Restaurant | `restaurant` | #B45016 |
| Restricted Area | `restricted-area` | #C33629 |
| Restroom | `restroom` | #7051A4 |
| Sad Face | `sad-face` | #33475B |
| Scales | `scales` | #33475B |
| Scenic Area | `scenic-area` | #197452 |
| School | `school` | #7051A4 |
| Seafood | `seafood` | #007EA6 |
| Seaplane Base | `seaplane-base` | #007EA6 |
| Shipwreck | `shipwreck` | #33475B |
| Shopping Center | `shopping-center` | #B45016 |
| Short Tower | `short-tower` | #33475B |
| Shower | `shower` | #007EA6 |
| Ski Resort | `ski-resort` | #1864BD |
| Skiing Area | `skiing-area` | #1864BD |
| Skull and Crossbones | `skull-and-crossbones` | #33475B |
| Small City | `small-city` | #8C5637 |
| Small Game | `small-game` | #8C5637 |
| Soft Field | `soft-field` | #197452 |
| Square, Blue | `square-blue` | #1864BD |
| Square, Green | `square-green` | #008564 |
| Square, Red | `square-red` | #CC3942 |
| Stadium | `stadium` | #197452 |
| State Hwy | `state-hwy` | #1864BD |
| Steak | `steak` | #B45016 |
| Street Intersection | `street-intersection` | #33475B |
| Stump | `stump` | #8C5637 |
| Summit | `summit` | #8C5637 |
| Swimming Area | `swimming-area` | #007EA6 |
| TACAN | `tacan` | #245786 |
| Tall Tower | `tall-tower` | #33475B |
| Telephone | `telephone` | #33475B |
| Tide/Current Prediction Station | `tide-current-prediction-station` | #007EA6 |
| Toll Booth | `toll-booth` | #1864BD |
| TracBack Point | `tracback-point` | #007EA6 |
| Trail Head | `trail-head` | #197452 |
| Tree Stand | `tree-stand` | #197452 |
| Treed Quarry | `treed-quarry` | #197452 |
| Triangle, Blue | `triangle-blue` | #1864BD |
| Triangle, Green | `triangle-green` | #008564 |
| Triangle, Red | `triangle-red` | #CC3942 |
| Truck | `truck` | #33475B |
| Truck Stop | `truck-stop` | #1864BD |
| Tunnel | `tunnel` | #33475B |
| U Marina | `u-marina` | #007EA6 |
| U stump | `u-stump` | #007EA6 |
| US hwy | `us-hwy` | #1864BD |
| Ultralight Area | `ultralight-area` | #245786 |
| Unknown Cache | `unknown-cache` | #8C5637 |
| Upland Game | `upland-game` | #8C5637 |
| VHF Omni-range | `vhf-omni-range` | #245786 |
| VOR-DME | `vor-dme` | #245786 |
| VOR/TACAN | `vor-tacan` | #245786 |
| Virtual cache | `virtual-cache` | #8C5637 |
| Water Hydrant | `water-hydrant` | #C33629 |
| Water Source | `water-source` | #007EA6 |
| Waterfowl | `waterfowl` | #007EA6 |
| Waypoint | `waypoint` | #7051A4 |
| Webcam Cache | `webcam-cache` | #8C5637 |
| Weed Bed | `weed-bed` | #197452 |
| Winery | `winery` | #7051A4 |
| Wrecker | `wrecker` | #33475B |
| Zoo | `zoo` | #8C5637 |
