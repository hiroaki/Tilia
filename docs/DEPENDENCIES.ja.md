[English](DEPENDENCIES.md)

# 同梱するブラウザ依存ライブラリ

Tiliaは、各コンポーネントやプラグインに同梱したJavaScriptとCSSを直接配信します。
ブラウザ向けの配信に、ビルド、バンドラー、パッケージ配信サーバー、npmインストールは不要です。npmでバージョンを固定した
LeafletはNodeテスト用であり、ブラウザのサンプルとfixtureはリポジトリに同梱した
配布物を読み込みます。

| ライブラリ | バージョン | 上流の配布元 | 同梱ファイル | ライセンス |
| --- | --- | --- | --- | --- |
| Leaflet | 2.0.0-beta.6 | [公式リリースZIP](https://github.com/Leaflet/Leaflet/releases/download/v2.0.0-beta.6/leaflet.zip) | `leaflet.js`（ESM）、`leaflet.js.map`、`leaflet.css`、`LICENSE` | BSD-2-Clause |
| leaflet-partially-editable-polyline | 0.4.0 | [公式タグのソースアーカイブ](https://api.github.com/repos/hiroaki/leaflet-partially-editable-polyline/tarball/v0.4.0) | `leaflet-partially-editable-polyline.js`、`leaflet-partially-editable-polyline.css`、`LICENSE` | 0BSD |
| exifr | 7.1.3 | [公式npm tarball](https://registry.npmjs.org/exifr/-/exifr-7.1.3.tgz) | `dist/lite.esm.js`を`lite.esm.js`として配置、`LICENSE` | MIT |
| fflate | 0.8.4 | [101arrowz/fflate](https://github.com/101arrowz/fflate/tree/v0.8.4) | `esm/browser.js` → `browser.js`、`LICENSE` | MIT |
| pbf | 4.0.2 | [mapbox/pbf](https://github.com/mapbox/pbf/tree/v4.0.2) | `index.js`、`LICENSE` | BSD-3-Clause |
| leaflet-pan-direction | `091aacb` | [hiroaki/leaflet-pan-direction](https://github.com/hiroaki/leaflet-pan-direction/tree/091aacbe3a866059b7d2e142ef07069923d68a33) | `src/bearing.js`、`src/headingAlgorithms.js`、`src/panDirectionTracker.js`、`LICENSE` | 0BSD |

[サンプル用CSS](../samples/markdown.css)は [github-markdown-css](https://github.com/sindresorhus/github-markdown-css) を変更したものです。元のバージョンは記録されていません。[MITライセンス](../LICENSES/github-markdown-css-MIT.txt)を同梱しています。

Leafletとexifrのアーカイブと各ファイルの
SHA-256は、[Leafletのmanifest](../src/map/vendor/leaflet/2.0.0-beta.6/manifest.json)と
[exifrのmanifest](../src/photo/vendor/exifr/7.1.3/manifest.json)に記録しています。
`npm test`でファイルの完全性、Node用Leafletのバージョンと配布物の一致、
サンプル・fixtureのローカル参照パスを検証します。

LeafletのグローバルビルドはTiliaでは不要なため、同梱していません。beta.6の配布物は
`-src`ビルドではなく、圧縮済みのESMビルドとグローバルビルドです。標準マーカーは
inline SVGを使うため、配信する`images/`ディレクトリはありません。同梱のソースマップは、
未改変のESMファイルと同じディレクトリに配置します。

GPXエディターは`plugins/x-gpx-editor/vendor/`を所有します。
[manifest](../plugins/x-gpx-editor/vendor/manifest.json)にv0.4.0の取得元、タグオブジェクト、
リリースコミット、アーカイブと同梱ファイルのSHA-256を記録し、`version`にリリース番号を記録しています。
正式版のJavaScriptは、`startEditing()`のゼロ始まりインデックス指定と同期的な編集終了に対応します。
`tests/editor-vendor-integrity.test.js`で一覧とファイルハッシュを検証します。
詳細は[v0.4.0のAPIリファレンス](https://github.com/hiroaki/leaflet-partially-editable-polyline/blob/v0.4.0/docs/API.md)を参照してください。

## 所有権

Coreの地図基盤が`src/map/vendor/leaflet/2.0.0-beta.6/`を所有します。
JPEG入力プラグイン（`tilia-jpeg-input`）は、既存のEXIFアダプターと同じPhoto配下にある
`src/photo/vendor/exifr/7.1.3/`を論理的に所有します。
Photo Domain・Renderer・UIはexifrに依存しません。JPEG入力プラグインをインストールしても
パーサーは読み込まず、最初のJPEG処理時にアダプターとバンドルをimportします。
プラグインを取り外すと、そのプラグインが所有する副作用は解放されますが、ブラウザの
ESモジュールキャッシュは解放されません。

ライブ交通プラグインは`plugins/x-live-transit/vendor/`を所有します。
[gtfs.js](../plugins/x-live-transit/gtfs.js)は`fflate/browser.js`で静的GTFSのZIPを展開し、
[snapshot.js](../plugins/x-live-transit/snapshot.js)は`pbf/index.js`でGTFS-RTの車両位置を読み取ります。
バージョンは[導入時のREADME](https://github.com/hiroaki/Tilia/blob/afb58b19d6701cf8c69a2b9013d36385af7e2ffc/plugins/x-live-transit/README.md)に基づきます。

Street Viewプラグインは`plugins/x-street-view/vendor/leaflet-pan-direction/`を所有し、
[loader.js](../plugins/x-street-view/loader.js)で地図のドラッグ方向を検出します。
表のコミットは同梱ファイルと照合した上流のリビジョンです。

Tiliaとプラグインはすべて、bare specifierの`leaflet`を使ってimportします。
ホストはimport mapの各スコープで同一のモジュールURLへ解決させる必要があり、
プラグインごとに別のLeafletを同梱してはいけません。Leaflet CSSは引き続きホストが
明示的に読み込みます。

## 静的配信

- コンポーネントの依存物を含む`src/`と`plugins/`を、相対配置を保って配信します。
  サンプルを使う場合は、対象のサンプルディレクトリとその素材も含めます。
- HTMLページを基準に、bare specifierの`leaflet`を
  `src/map/vendor/leaflet/2.0.0-beta.6/leaflet.js`へマッピングし、
  `src/map/vendor/leaflet/2.0.0-beta.6/leaflet.css`を読み込みます。
  クラスの同一性を保つため、Tiliaとプラグインで同一のモジュールURLを使います。
- exifrは`src/photo/exif.js`からの相対パスで遅延読み込みします。exifr用のimport map設定は
  不要です。プラグインのインストール時やGPXのみの利用ではバンドルを取得しません。
- HTTP(S)で配信し、JavaScriptとCSSに適切なMIME typeを設定します。ホストページのCSPでは
  同一オリジンのスクリプトを許可する必要があります。ホスト側のインラインスクリプトと
  import mapに必要なポリシーも引き続き必要であり、ローカル同梱だけでCSPが完成するわけではありません。
- 地図タイル、ルーティング、交通データ配信、リモートGPX、ナビゲーションの各サービスのネットワーク要件は
  従来どおりです。この変更でなくなるのは、ライブラリのCDNへのリクエストだけです。
- バージョン付きパスは長期キャッシュに対応します。依存物の更新時は、HTMLの参照を切り替える前に
  新しいvendorディレクトリを配信し、古いHTMLがキャッシュされている間は旧ファイルも残します。

## Leaflet betaとの互換性

[公式リリースノート](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.6)と
[タグ固定の移行ガイド](https://github.com/Leaflet/Leaflet/blob/v2.0.0-beta.6/MIGRATION.md)を参照してください。
beta.6はBaseline 2022のブラウザ（Safari 15.4以降）を対象とするプレリリースです。

- default exportと入れ子のクラス名は廃止されました。名前付きimportまたはnamespace importを
  使います。Tiliaと同梱プラグインは、すでに名前付きimportとコンストラクターを持つESのサブクラスを使っています。
- `preferCanvas`は廃止されました。ブラウザでは実際のRendererを渡します。
  RendererインスタンスはMapごとに新しく生成し、複数のMapで共有しないでください。

  ```js
  import { Canvas } from "leaflet";
  const app = createDefaultTiliaApp("map", {
    baseMapOptions: { mapOptions: { renderer: new Canvas() } },
  });
  ```

- 標準マーカーは25×46のinline SVGになりました。ベクター座標の小数精度、パン・ズームの
  既定値、タイルのreferrer policyも上流で変更されています。
- イベントの停止状態は非公開のWeakSetで管理されます。Tiliaは`_stopped`へ書き込まず、
  公開APIの`DomEvent.stopPropagation()`を呼び出します。
- ドラッグはdocumentのリスナーではなく、Pointer Captureと要素のリスナーを使います。
  回帰テストでは、EventTargetを横断してネイティブリスナーを監査します。
- 地図のCSSは独立したstacking contextを作り、コントロールとポップアップ以外では
  テキスト選択を無効にします。ホスト独自のpaneでは`user-select: text`が必要になる場合があります。

## Leaflet beta.1からbeta.4への変更

Canvas入力はMapのhit testへ移ったため、canvas要素へ入力リスナーを追加しないでください。
座標検証は厳格化され、アニメーション中の表示変更は移動先を基準に合成されます。
Tiliaはlayer／Mapのイベント、有効な数値座標、公開リスナーAPIを使っており、実行コードの
互換性修正はこの更新では不要でした。

## Leaflet beta.4からbeta.6への変更

beta.5ではCanvasのクリック判定が厳密になり、オーバーレイとカスタムpaneのレンダラーへの
ホストCSSリセットの影響が抑えられます。マーカーの`dragstart`と`movestart`には
元の入力イベントが含まれます。beta.6ではズーム・再描画時のタイル保持と読み込みが変わり、
ドラッグ途中でマーカーを削除したりドラッグを無効にしたりすると`dragend`が発生します。
[beta.5リリースノート](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.5) ·
[beta.6リリースノート](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.6)

エディターv0.4.0のpeer範囲は`^2.0.0-beta.3`です。Tiliaではbeta.6との組み合わせを
SVGとCanvasでテストし、ドラッグの中断や編集終了時の後処理も確認します。

## 更新

タグで固定した上流の配布物を取得し、公開された完全性情報がある場合はそれを検証してから、
必要なファイルを未改変でコピーします。所有コンポーネントの同梱ファイルと既存のmanifest（ある場合）、npmの固定バージョンとlockfile（Leafletの場合）、import map、CSSリンク、文書を
まとめて更新します。`npm test`と`npm run test:smoke`を実行し、SVG/Canvasのエディター、
プラグイン、EXIFのライフサイクル、ネストした静的配信を検証してください。
上記のmanifestによるハッシュ検証の対象はLeaflet、exifr、leaflet-partially-editable-polylineです。
fflate、pbf、leaflet-pan-directionには同梱のmanifestがないため、更新時に上流の配布物と
同梱ファイル（ライセンスを含む）を照合してください。

プラグインの`vendor/`ディレクトリにある独立ライブラリも、Tilia内で直接パッチを当てず、
各ライブラリの上流プロジェクトから更新してください。
