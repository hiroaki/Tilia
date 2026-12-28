// v1 accepts explicit commands only. Parse every character, including separators,
// so malformed data cannot silently render a valid prefix of a path.
const sizes = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const inside = value => value >= 0 && value <= 24;

export function validPath(d) {
  if (typeof d !== "string" || d.length > 1024 || !/^[Mm]/.test(d) || /[^ -~]/.test(d)) return false;
  const number = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)/y;
  let x = 0, y = 0, startX = 0, startY = 0, controlX = 0, controlY = 0;
  let previous = "", count = 0, drawn = false;
  for (let i = 0; i < d.length;) {
    const raw = d[i++], command = raw.toUpperCase();
    if (!Object.hasOwn(sizes, command) || ++count > 128) return false;
    const args = [];
    for (let j = 0; j < sizes[command]; j++) {
      const before = i;
      while (d[i] === " ") i++;
      if (j && i === before && d[i] !== "-" && d[i] !== "+") return false;
      number.lastIndex = i;
      const token = number.exec(d)?.[0];
      if (!token || (command === "A" && (j === 3 || j === 4) && !/^[01]$/.test(token))) return false;
      args.push(Number(token));
      i = number.lastIndex;
    }
    while (d[i] === " ") i++;
    const dx = raw === command ? 0 : x, dy = raw === command ? 0 : y;
    if (command === "Z") {
      x = startX; y = startY;
    } else if (command === "H") x = dx + args[0];
    else if (command === "V") y = dy + args[0];
    else {
      if (command === "A" && (!inside(args[0]) || !inside(args[1]) || Math.abs(args[2]) > 360)) return false;
      // Smooth curves reflect the preceding control point, even when omitted.
      const reflect = (command === "S" && "CS".includes(previous)) ||
        (command === "T" && "QT".includes(previous));
      controlX = reflect ? 2 * x - controlX : x;
      controlY = reflect ? 2 * y - controlY : y;
      if (!inside(controlX) || !inside(controlY)) return false;
      for (let j = 0; command !== "A" && j < args.length - 2; j += 2) {
        controlX = dx + args[j]; controlY = dy + args[j + 1];
        if (!inside(controlX) || !inside(controlY)) return false;
      }
      x = dx + args.at(-2); y = dy + args.at(-1);
      if (command === "M") { startX = x; startY = y; }
    }
    if (!inside(x) || !inside(y)) return false;
    if (command !== "M" && command !== "Z") drawn = true;
    previous = command;
  }
  return drawn;
}
