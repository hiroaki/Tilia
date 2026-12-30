# 経路検索

[English](README.md)

`x-route-search` は、[Phloem](https://github.com/hiroaki/Phloem) 互換のルーティングサービスを使って指定地点間の経路を検索するプラグインです。候補を地図上で確認し、必要な GPX データを取り込むことで、閲覧・編集・出力に利用できます。公共交通の探索とは独立した機能です。

<a id="installation"></a>

## 導入方法

利用には `tilia-gpx-domain`、`tilia-panel`、`tilia-toolbar` が必要ですが、Tilia が自動で有効にします。別途、Phloem 互換の `POST /route` を提供するルーティングサービスが必要です。取り込んだ GPX の地図表示には `tilia-gpx-renderer`、ポップアップには `tilia-gpx-ui` と `tilia-map-selection-presenter` を追加します。

[ルート README の基本的な使い方](../../README.ja.md#basic-usage)に従って地図を用意し、アプリに組み込みます。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter",
    "tilia-layers", "x-route-search",
  ],
  pluginOptions: {
    "x-route-search": { endpoint: "http://127.0.0.1:3000/route" },
  },
});
await app.ready;
```

ルーティングサービスは Tilia に同梱されていません。自分で起動する場合は[サンプルの Phloem 構築ガイド](../../samples/editor/guide.ja.html)を参照してください。

<a id="configuration"></a>

## 設定

| オプション | 標準値 | 意味 |
| --- | --- | --- |
| `endpoint` | `"http://127.0.0.1:3000/route"` | 経路リクエストの完全なURL |
| `apiKey` | `""` | リクエストに送る任意のAPIキー |
| `timeoutMs` | `5000` | リクエストのタイムアウト時間（正の値、ミリ秒） |
| `locale` | 省略 | Auto 選択時に優先する案内言語 |
| `instructionLanguages` | `[]` | 追加の言語候補を指定する `{ locale, label }` の配列 |
| `defaultProfile` | `"car"` | 初期プロファイル：`car`, `bike`, `foot` |
| `profileOptions` | 3種類すべて | 選択肢に表示するプロファイル ID。不明な ID は除外 |
| `position`, `priority`, `edgePolicy`, `rank` | 共通の既定値 | ツールバーの配置と順序。[操作部品の配置](../../docs/PLUGINS.ja.md#control-placement)を参照 |

公開ページでは、`endpoint` に実際のサービスの URL を指定してください。ページとサービスのオリジンが異なる場合は、サービス側で CORS の許可が必要です。HTTPS ページからは、ブラウザでアクセスでき、ページのセキュリティポリシーに適合するサービスを利用してください。

プロファイルの既定の選択肢は Car、Bike、Foot です。`profileOptions` で絞り込めますが、有効な ID が一件も残らなければ三種類すべてを提示します。既定に指定したプロファイルが選択肢にない場合は先頭の選択肢を初期選択とします。案内言語には Auto、日本語、English があり、`instructionLanguages` で候補を追加できます。

ブラウザーで動作するため、公開アプリの設定に秘密にすべき認証情報を埋め込まないでください。

<a id="usage"></a>

## 使い方

共通のサイドパネルで **Route search** を開き、プロファイル、Start／Goal、任意の Via 点を設定して **Search Routes** を押します。**Instruction language** は案内文の言語を指定します。Auto は設定の `locale`、ブラウザーの優先言語、上流の既定言語の順で決定します。

地図を右クリックして地点を指定することもできます。位置を調整するときは、地点のマーカーをドラッグします。

検索結果が地図に表示され、パネルで距離、所要時間、経路の提供元、警告を確認できます。候補が複数なら目的の候補を選び、**Waypoints**、**Routes**、**Tracks** のうち必要な種別を指定して **Import** を押すと、1件の GPX が登録されます。初期選択は Tracks のみです。旧 Phloem でも Tracks と入力地点の Waypoints は登録できます。案内がないときは Routes が利用できない理由を表示します。

Waypoints の座標は、検索時に指定した Start／Via／Goal のままです。サービスから対応する採用地点（経路上の座標）が返された場合は、その座標を各ウェイポイントの説明に記録します。Routes には案内地点を、Tracks には経路形状を使います。

パネルを閉じるとプレビューは地図から消えますが、結果と選択は残ります。パネルを開き直すと、再検索せずにプレビューが戻ります。検索条件を変更した場合は、以前の結果が破棄されます。**Cancel** は検索や結果を取り消して入力地点を保持し、**Clear Form** は入力地点も消去します。案内言語と GPX 種別の選択はプラグインを取り外すまで保持します。

<a id="implementation-reference"></a>

## 実装・サービス連携の参考情報

以下は開発者やサービス連携担当者向けの、プラグイン内部のクライアント・変換・プレビューの仕様です。追加の Tilia 公開 API を定義するものではありません。

<a id="search-result"></a>

### 検索結果

[client.js](client.js) の `requestPhloemRoutes({ endpoint, apiKey, profile, points, options, timeoutMs, signal, scope })` は、`options.include_details: true` と呼び出し元のオプションを指定した `POST /route` リクエストを1回送信します。案内言語は呼び出し側が決定し、`options.locale` に `ja-JP` などを指定します。同じリクエストは詳細を返さない旧 Phloem にも対応します。

結果は `profile`、リクエスト時点の `points`、要求した `locale`（省略時は `null`）、`candidates`、`diagnostics` からなります。一時的な検索データとして保持し、プレビューに元の応答や GPX 文書は必要ありません。

- `candidates` は `route` または `routes[]` から有効な候補を上流の順序で取り出した配列です。候補選択には配列インデックス、元の位置の識別には `sourceIndex` を使います。プレビューは `candidate.geometry.coordinates` の `lat` と `lon` を参照します。
- 座標は有限の数値で、緯度 −90〜90、経度 −180〜180 の範囲が必要です。Phloem の `[lon, lat]` または `[lon, lat, elevation]` に対応し、互換サービスの基本形状には数値の `{lat, lon, elevation?}` も受け付けます。不正な XY は候補全体を無効にします。不正または未設定の標高は `null`、有限の標高には 0 や負の値も含みます。GPX 出力は経度 +180 を −180 として記録します。
- `snappedWaypoints` は `status` と、利用可能な場合の `items` を持ちます。入力インデックスで採用地点と対応付けます。不正座標や件数不一致があれば採用地点全体が利用できません。
- `instructions` は `status` と、`available` または `empty` の場合の `items` を持ちます。`snappedWaypoints` と `instructions` はどちらも、該当項目がなければ `missing`、利用不能なら `invalid` です。不正な案内地点の座標は案内全体を無効にします。任意属性の値が不正な場合は `null` とし、診断情報を残します。上流の警告があれば、利用可能な案内でも部分的な場合があります。
- 候補の `warnings` は上流のメッセージをそのまま含み、候補の `diagnostics` は任意項目の検証結果を表します。結果全体の `diagnostics` は除外された候補と警告を保持します。全候補が無効なら `invalid_response` 例外を送出し、`error.details.diagnostics` に診断情報を格納します。HTTP エラー、タイムアウト、キャンセルはクライアントの既存処理に従います。

各案内には `coordinate`、`text`、`streetName`、`distanceMeters`、`durationSeconds`、`providerCode` があります。距離と標高は m、時間は秒で、数値 0 は保持し、欠落値は `null` です。`providerCode` は候補の `provider` に応じて解釈します。

<a id="convert-a-selected-candidate"></a>

### 選択候補の GPX 変換

[gpx.js](gpx.js) の `createRouteGpx(result, candidateIndex, { waypoints, routes, tracks })` に種別ごとの真偽値を渡します。戻り値は `{ document, unavailable }` です。`document` が null でなければ、ユーザーの確定時に公開 GPX ドメインの `create()` に渡します。変換には副作用がないため、同じ検索結果に対して種別を変えながら繰り返し実行できます。

- Waypoints は入力時の Start、Via、Goal を保持し、対応する採用地点があれば GPX の小数フォーマッタによる緯度・経度を説明に記載します。
- Routes は上流の案内順、解決した座標、任意の道路名・説明・標高を使います。`candidate.instructions.status` が `available` の場合だけ生成でき、同一座標の繰り返しを保持します。
- Tracks は候補の形状全体を順に使い、利用できる標高を保持します。時刻は推定しません。
- 種別を一つも選んでいない場合や、選んだ種別がすべて利用できない場合は `document: null` です。`unavailable` には選択した利用不能の種別と理由を返し、他の選択種別は変換できます。有効な候補にはトラック形状、有効な検索にはウェイポイント用の入力地点があります。

<a id="search-panel-and-preview"></a>

### パネル・プレビュー・取り込み

プラグインが検索結果とプレビューを所有します。Leaflet グループのポリラインは geometry band、非対話的な案内番号マーカーは markers band、入力マーカーは modal band にあります。プレビューはパネルがマウントされている間に表示されます。[preview.js](preview.js) の `PREVIEW_LINE_STYLE` は線の色・太さ・不透明度・`dashArray`、`createInstructionIcon` はマーカーの寸法と基準位置、[styles.css](styles.css) の `.tilia-route-preview-point` は形状・色を定義します。取り込み後の GPX データは GPX レンダラーが描画します。

候補選択と GPX 種別の指定は独立しており、明示的な案内言語は設定の `locale` より優先します。追加候補の例は `instructionLanguages: [{ locale: "fr-FR", label: "Français" }]` です。パネルを閉じても検索・取り込み処理は続きます。開き直すと、再検索や地図移動を行わずにプレビューを復元します。検索条件を変更したり新たに検索したりすると、以前の結果は破棄されます。

取り込みは一つの選択候補を変換・登録します。確定前の失敗が確認できる場合は結果を保持し、再試行できます。登録できたかどうかが不明な場合は検索結果を破棄するため、次の検索の前に Layers で登録の有無を確認してください。登録が成功した場合も、UI を更新する前に検索結果を破棄します。旧 `importLimit` オプションは廃止済みです。登録時に GPX ドメインが正規文書を検証しますが、XML 入力制限とエディタの追加制限は検索結果の変換に適用されません。

<a id="test-data"></a>

### テストデータ

[Phloem のフィクスチャー](../../tests/fixtures/route-search/phloem)は旧形式、詳細情報、標高、部分的な詳細、Via を対象としています。
