import './fixtures/offline-network.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as thumbnails from '../src/shared/telegram-thumbnails.mjs';
test('macOS ImageIO command is a fixed app helper, no shell or image arguments',()=>{
 const mac=thumbnails.decoderCommand('darwin');
 assert.equal(mac.executable,fileURLToPath(new URL('../../runtime/helpers/umh-image-check',import.meta.url)));
 assert.deepEqual(mac.args,[]);
 assert.equal(thumbnails.decoderCommand('linux'),null);
});
test('Windows decoder is a fixed system command and does not receive image bytes in argv',()=>{
 const win=thumbnails.decoderCommand('win32');
 assert.ok(path.win32.isAbsolute(win.executable));
 assert.equal(path.win32.basename(win.executable),'powershell.exe');
 assert.deepEqual(win.args.slice(0,-1),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand']);
});
