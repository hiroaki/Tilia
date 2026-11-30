import { assertHardLimit } from "./limits.js";

function skipXmlSpace(source, index) {
  while (source[index] === " " || source[index] === "\n" || source[index] === "\r" || source[index] === "\t") index += 1;
  return index;
}

// Bound allocation before DOMParser. Leave XML names, namespaces, references
// and document validity to the parser. Reject ambiguous markup before it can
// hide tags, attributes or depth from the counters.
export function assertXmlComplexity(source, limits, fileName) {
  const invalid = () => { throw new Error(`Invalid GPX XML: ${fileName}`); };
  const name = /[^ \t\r\n<>'"=/]+/y;
  function nameEnd(start) {
    name.lastIndex = start;
    if (!name.test(source)) invalid();
    return name.lastIndex;
  }
  function afterSection(start, terminator) {
    const end = source.indexOf(terminator, start);
    if (end === -1) invalid();
    return end + terminator.length;
  }

  // Store source offsets for open names so matching never copies tag names.
  const openNames = [];
  let elements = 0;
  let index = 0;
  while ((index = source.indexOf("<", index)) !== -1) {
    if (source.startsWith("<!--", index)) {
      const end = afterSection(index + 4, "--");
      if (source[end] !== ">") invalid();
      index = end + 1;
      continue;
    }
    if (source.startsWith("<![CDATA[", index)) {
      index = afterSection(index + 9, "]]>");
      continue;
    }
    if (source.startsWith("<?", index)) {
      index = afterSection(index + 2, "?>");
      continue;
    }
    if (source.startsWith("<!DOCTYPE", index)) {
      throw new Error(`DOCTYPE is not allowed in GPX: ${fileName}`);
    }
    if (source.startsWith("<!", index)) invalid();

    const closing = source[index + 1] === "/";
    const start = index + (closing ? 2 : 1);
    const end = nameEnd(start);
    index = skipXmlSpace(source, end);
    if (closing) {
      const length = openNames.pop();
      const open = openNames.pop();
      if (source[index] !== ">" || end - start !== length) invalid();
      for (let offset = 0; offset < length; offset += 1) {
        if (source[open + offset] !== source[start + offset]) invalid();
      }
      index += 1;
      continue;
    }

    elements += 1;
    assertHardLimit(limits, "maxXmlElements", elements, fileName);
    assertHardLimit(limits, "maxXmlDepth", openNames.length / 2 + 1, fileName);
    let attributes = 0;
    let previousEnd = end;
    while (source[index] !== ">" && !source.startsWith("/>", index)) {
      if (index === previousEnd) invalid();
      const equals = skipXmlSpace(source, nameEnd(index));
      if (source[equals] !== "=") invalid();
      const valueStart = skipXmlSpace(source, equals + 1);
      const quote = source[valueStart];
      if (quote !== '"' && quote !== "'") invalid();
      attributes += 1;
      assertHardLimit(limits, "maxXmlAttributesPerElement", attributes, fileName);
      index = valueStart + 1;
      while (source[index] !== quote) {
        if (index === source.length || source[index] === "<") invalid();
        index += 1;
      }
      previousEnd = index + 1;
      index = skipXmlSpace(source, previousEnd);
    }
    if (source[index] === ">") {
      openNames.push(start, end - start);
      index += 1;
    } else {
      index += 2;
    }
  }
  if (openNames.length) invalid();
}
