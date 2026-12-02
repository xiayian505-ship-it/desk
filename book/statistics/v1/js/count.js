"use strict";

/* 以 Unicode code point 計算字元，而不是 UTF-16 code unit。
 * CRLF 統一為一個換行；Unicode P 類標點逐字計數。
 * 每個非空白實體行算一段，不計視窗自動折行。
 */
function count_text(raw_text) {
    const text = raw_text.replace(/\r\n?/g, "\n");
    const whitespace_pattern = /\s/u;
    const punctuation_pattern = /\p{P}/u;
    let total = 0;
    let whitespace = 0;
    let punctuation = 0;

    for (const character of text) {
        total += 1;

        if (whitespace_pattern.test(character)) {
            whitespace += 1;
        } else if (punctuation_pattern.test(character)) {
            punctuation += 1;
        }
    }

    const lines = text === "" ? [] : text.split(/\n|\u2028|\u2029/u);
    const paragraph_count = lines.filter(function (line) {
        return line.trim() !== "";
    }).length;

    return {
        total_count: total,
        nonspace_count: total - whitespace,
        text_count: total - whitespace - punctuation,
        punctuation_count: punctuation,
        whitespace_count: whitespace,
        paragraph_count: paragraph_count,
        line_count: lines.length
    };
}
