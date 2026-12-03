export type WrappedText = {
  lines: string[];
  truncated: boolean;
};

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** SVG metni otomatik kırmaz; kart için deterministik satır kaydırma yapar. */
export function wrapCardText(
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number,
): WrappedText {
  const normalized = cleanText(text);
  if (!normalized) {
    return { lines: [], truncated: false };
  }

  const avgCharWidth = fontSize * 0.56;
  const perLine = Math.max(6, Math.floor(maxWidth / avgCharWidth));
  const words = normalized.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= perLine) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
    }

    if (lines.length >= maxLines) {
      break;
    }

    if (word.length > perLine) {
      const chunk = word.slice(0, perLine);
      lines.push(chunk);
      current = word.slice(perLine);
      if (lines.length >= maxLines) {
        break;
      }
    } else {
      current = word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  const shown = lines.join(' ').trim();
  const truncated =
    shown.length < normalized.length || (lines.length >= maxLines && current.length > 0);
  if (truncated && lines.length > 0) {
    const lastIndex = lines.length - 1;
    const last = lines[lastIndex] ?? '';
    lines[lastIndex] = `${last.slice(0, Math.max(0, perLine - 1)).trimEnd()}…`;
  }

  return { lines: lines.slice(0, maxLines), truncated };
}

export function clampCardText(text: string, maxLength = 1400): string {
  const value = text.replace(/\r\n/g, '\n').trim();
  return value.length > maxLength ? value.slice(0, maxLength).trimEnd() : value;
}
