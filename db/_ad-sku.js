/**
 * Amazon 広告 SKU 正規化。
 *
 * 広告キャンペーン名の末尾に「…_DEMO-001-1_キーワード」「…_DEMO-001-1_商品」のように
 * サフィックスを足して流入を分ける運用があると、広告取込はコード部を丸ごと sku_code に
 * 保存する＝実在しない幽霊 SKU（"DEMO-001-1_キーワード"）としてキャンペーン別の行が立つ。
 *
 * 方針: 取込データはキャンペーン別の行のまま保持し（流入を分けて比較する用途）、
 * 集計・照合層だけが本関数で「本体 SKU」（最初の '_' より前）へ寄せる。
 * 実在 SKU は「商品コード-属性コード」形式でアンダースコアを含まないため安全。
 * 楽天/Yahoo の product_code は '_' を含み得るので Amazon 行に限定して使うこと。
 */

/** "DEMO-001-1_キーワード" → "DEMO-001-1"（'_' が無ければそのまま）。 */
function baseAdSku(code) {
  const s = String(code == null ? '' : code);
  const i = s.indexOf('_');
  return i > 0 ? s.slice(0, i) : s;
}

/** SQL 式: 列 col を本体 SKU に正規化（Amazon 行での使用限定・baseAdSku と同一規約）。 */
function sqlBaseAdSku(col) {
  return `CASE WHEN instr(${col}, '_') > 0 THEN substr(${col}, 1, instr(${col}, '_') - 1) ELSE ${col} END`;
}

module.exports = { baseAdSku, sqlBaseAdSku };
