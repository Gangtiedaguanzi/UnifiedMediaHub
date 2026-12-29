import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import markers from './marker-data.mjs';

const limit = 24 * 1024;
const prefixLength = 3;
const eoi = Buffer.from([0xff, 0xd9]);

function assembleTemplate() {
  const sections = [Buffer.from([0xff, 0xd8])];
  let size = sections[0].length;
  let dimensions;
  for (const [code, text] of markers) {
    const body = Buffer.from(text, 'base64');
    const marker = Buffer.from([0xff, code, 0, 0]);
    marker.writeUInt16BE(body.length + 2, 2);
    if (code === 0xc0) {
      // SOF0 starts with precision, then Y (height) and X (width).
      if (dimensions !== undefined || body[0] !== 8 || body.length < 6) {
        throw new Error('Invalid generated SOF0');
      }
      dimensions = size + marker.length + 1;
    }
    sections.push(marker, body);
    size += marker.length + body.length;
  }
  if (dimensions === undefined || markers.at(-1)[0] !== 0xda) {
    throw new Error('Incomplete generated JPEG template');
  }
  return { header: Buffer.concat(sections), dimensions };
}
const { header, dimensions } = assembleTemplate();

// Structural reconstruction only. The caller must handle a failed image decode.
export function expandStripped(input) {
  if (!types.isUint8Array(input) || input.length <= prefixLength ||
      input.length - prefixLength + header.length + eoi.length > limit) return null;

  const bytes = Buffer.from(input);
  const [version, height, width] = bytes;
  if (version !== 1 || !height || !width) return null;
  const scan = bytes.subarray(prefixLength);
  // No DRI section in this profile. Only a stuffed zero may follow FF.
  for (let i = 0; i < scan.length; i++) {
    if (scan[i] === 0xff && scan[++i] !== 0) return null;
  }
  const jpeg = Buffer.concat([header, scan, eoi]);
  jpeg.writeUInt16BE(height, dimensions);
  jpeg.writeUInt16BE(width, dimensions + 2);
  return jpeg;
}
