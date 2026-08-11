function attributeValue(tag, attribute) {
  const match = tag.match(new RegExp(`\\b${attribute}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "iu"));
  return match ? match[2] : null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function contentById(html, id) {
  const openingTags = /<([a-z][a-z0-9:-]*)\b[^>]*>/giu;
  let opening;
  while ((opening = openingTags.exec(html))) {
    if (attributeValue(opening[0], "id") !== id) continue;
    const tagName = opening[1];
    const nestedTags = new RegExp(`<\\s*(/?)\\s*${escapeRegExp(tagName)}\\b[^>]*>`, "giu");
    const contentStart = openingTags.lastIndex;
    let depth = 1;
    nestedTags.lastIndex = contentStart;
    let nested;
    while ((nested = nestedTags.exec(html))) {
      if (nested[1]) {
        depth -= 1;
        if (depth === 0) return html.slice(contentStart, nested.index);
      } else if (!/\/\s*>$/u.test(nested[0])) {
        depth += 1;
      }
    }
    return "";
  }
  return "";
}
