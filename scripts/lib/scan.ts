import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

const EMBEDDED_ZIP = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/g;
/** Shorter values would match unrelated text. */
export const MIN_LENGTH = 6;

/** Each form in which a secret could appear. */
const formsOf = (secret: string): string[] => [
  secret,
  encodeURIComponent(secret),
  new URLSearchParams([['', secret]]).toString().slice(1),
  JSON.stringify(secret).slice(1, -1),
  Buffer.from(secret).toString('base64').replace(/=+$/, ''),
];

/** Returns the files that contain a secret, looking inside zip files and HTML reports as well. */
export function findSecrets(
  folders: readonly string[],
  secrets: Readonly<Record<string, string>>,
): { file: string; variable: string }[] {
  const needles = Object.entries(secrets)
    .filter(([, value]) => value.length >= MIN_LENGTH)
    .map(([variable, value]) => ({ variable, forms: formsOf(value).map((f) => Buffer.from(f)) }));
  const found: { file: string; variable: string }[] = [];

  const scan = (file: string, content: Buffer): void => {
    for (const { variable, forms } of needles) {
      if (forms.some((form) => content.includes(form))) found.push({ file, variable });
    }
    const archives = content.subarray(0, 2).toString() === 'PK' ? [content] : [];
    if (file.endsWith('.html')) {
      for (const [, data = ''] of content.toString('latin1').matchAll(EMBEDDED_ZIP)) {
        archives.push(Buffer.from(data, 'base64'));
      }
    }
    for (const archive of archives) {
      for (const [name, entry] of Object.entries(unzipSync(archive))) {
        scan(`${file}!${name}`, Buffer.from(entry));
      }
    }
  };

  for (const folder of folders.filter((name) => existsSync(name))) {
    for (const name of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
      const file = path.join(folder, name);
      if (statSync(file).isFile()) scan(file, readFileSync(file));
    }
  }
  return found;
}
