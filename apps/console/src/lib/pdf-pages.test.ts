import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { getDocument, VerbosityLevel, version } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

import { pdfAssets, pdfFailure } from './pdf-pages';

/** Two pages, made with pdfkit and locked with the password "secret". */
const LOCKED = [
  'JVBERi0xLjcKJf////8KOCAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDEgMCBSCi9NZWRpYUJveCBbMCAwIDIwMCAz',
  'MDBdCi9Db250ZW50cyA2IDAgUgovUmVzb3VyY2VzIDcgMCBSCi9Vc2VyVW5pdCAxCj4+CmVuZG9iago3IDAgb2JqCjw8Ci9Q',
  'cm9jU2V0IFsvUERGIC9UZXh0IC9JbWFnZUIgL0ltYWdlQyAvSW1hZ2VJXQovRm9udCA8PAovRjEgOSAwIFIKPj4KL0NvbG9y',
  'U3BhY2UgPDwKPj4KPj4KZW5kb2JqCjYgMCBvYmoKPDwKL0xlbmd0aCAxMjgKL0ZpbHRlciAvRmxhdGVEZWNvZGUKPj4Kc3Ry',
  'ZWFtCko7z3Co7thDM7nZU8Q/mkZd5ZFvGLslXNMO1EwIuoLbp9gzIVNCwrtV7B4K2n8zVBhS7NfAglawCa4uWjLha0ZIvNmx',
  'K9GTQJzZ8RZ8ndnh0gX1dnUf0CbrWLCXZO9Gc71DzzoFcJ33YdxNqLc9FllbAbqoPZ6hy6a9b2eKtlAkCmVuZHN0cmVhbQpl',
  'bmRvYmoKMTIgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1BhcmVudCAxIDAgUgovTWVkaWFCb3ggWzAgMCAyMDAgMzAwXQovQ29u',
  'dGVudHMgMTAgMCBSCi9SZXNvdXJjZXMgMTEgMCBSCi9Vc2VyVW5pdCAxCj4+CmVuZG9iagoxMSAwIG9iago8PAovUHJvY1Nl',
  'dCBbL1BERiAvVGV4dCAvSW1hZ2VCIC9JbWFnZUMgL0ltYWdlSV0KL0ZvbnQgPDwKL0YxIDkgMCBSCj4+Ci9Db2xvclNwYWNl',
  'IDw8Cj4+Cj4+CmVuZG9iagoxMCAwIG9iago8PAovTGVuZ3RoIDEyOAovRmlsdGVyIC9GbGF0ZURlY29kZQo+PgpzdHJlYW0K',
  '52zOvLQ21NkBhjehVozcdU0pcr9Tsopfh+M1jP2tMxNjeYF5fVPGKxcNvzwussbv1bUC6odtzYHgQrwoFKU6MRtv1CbvJUNf',
  'diSPtSmOx8dV6KSlSFZXeiuHvCkjiGAL3biAACBW5WF1JJDkkm/AZ6eQ5je0Tnig8qgbhDaORo8KZW5kc3RyZWFtCmVuZG9i',
  'agoxNCAwIG9iagoobVxmATNcbm0zDhFzV5Uv5GVU6suOv3g4bBzAiKRotURkgSkKZW5kb2JqCjE1IDAgb2JqCiiHipBvkl5D',
  'j6iHTiyiO1xiKxNWK1xyB78zyxzy1koQBaLUKQplbmRvYmoKMTYgMCBvYmoKKFxiXGYHMwSJ1hJOuc1fu7M09o8+drvOIC/7',
  'W5xt00/5XG5gscfb36cRjkqljqpnfp+zZikKZW5kb2JqCjEzIDAgb2JqCjw8Ci9Qcm9kdWNlciAxNCAwIFIKL0NyZWF0b3Ig',
  'MTUgMCBSCi9DcmVhdGlvbkRhdGUgMTYgMCBSCj4+CmVuZG9iago5IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9CYXNlRm9udCAv',
  'SGVsdmV0aWNhCi9TdWJ0eXBlIC9UeXBlMQovRW5jb2RpbmcgL1dpbkFuc2lFbmNvZGluZwo+PgplbmRvYmoKNCAwIG9iago8',
  'PAo+PgplbmRvYmoKMTcgMCBvYmoKPDwKL2xlbmd0aCA2NzMKL1R5cGUgL01ldGFkYXRhCi9TdWJ0eXBlIC9YTUwKL0xlbmd0',
  'aCA3MDQKPj4Kc3RyZWFtCuV0sBa8s1PJ35XisXXw/QkMF8tBxwSSU9mIEIpc6UdvVWyCVbsDkE0puax4e5kop0T9i1E2KAHA',
  'oShE3Fch140WBPnkVcQB8plhV1KvZsAcmZ7wd2v+jYSALL/LP22Psbmku7oyEeIusU8f8h2QPaOcoHqd3YdaOouMd4woK4bc',
  'wswpoMu09xKGrY2oBTxzKEPMyEWluY0BK+IY5aJtxBOgU3bqQuSm1nf/9eXw2gUvChSKhpa5PlbxC98DBH2gZ9eroc73zNjI',
  'qOMxOFMh4KBoWXiDg4eujMxY7izrQxekjuWLTfDKAoX5A7q9prIug1A2Nggw4HirRzndmTWAcBcwfSRJ8FH54PGWUGa6B4mw',
  'FsKzydf3e/DsRR42LeIq8M2I1049Ka01MpGhz0djpKZbmVQt8wttoj7vxNR+iphY7GdgXHrx57+aTPB7DxwBI+VYYrzHHzdK',
  'bpPtn7AbVnKwLWGT6qD6qoT7Hu+Z54E+mRbqocQq2uDx4+vRiWKQQNbvRyu3Q6LK26m90J7kZ3PfeQW71xJCcVAOm2UqefUV',
  'ADtkTn5RZOb6bqCcPSiKZyWU1wwZ4Z9NiVgKxZwqBozxgdpitRah/omwGUIyMvPr0ycUXOKRHErbIlLBcHf7RAB4VO078zDn',
  'yuqPtnOku6wv1MyMDwwMBkt9RBhi7Osa86gvkjom8hZV1sVzLoV46+SFZwAboGN/wfdZlNbTT77bDW2HDdqy3L1HeLSidCdS',
  'ywaxgJrvMjQPR7jkQZoqhqk1JaMlvHcKUWwSpwzr8LNGIDTtq447jgSFnejBcZHO+FObLhLDh2q+QrAGziRqXrI/Rp5Q1ARK',
  'lZbBSaImjwlzQZwLfaddmtECi32iOlYMjbDqD3DPnrqK4IVbfG/GAx57RihOCvcwXuAN0d3HsWQxwNERrOHYNKBjwX+QNQ1F',
  'CmVuZHN0cmVhbQplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMSAwIFIKL05hbWVzIDIgMCBSCi9N',
  'ZXRhZGF0YSAxNyAwIFIKPj4KZW5kb2JqCjEgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9Db3VudCAyCi9LaWRzIFs4IDAgUiAx',
  'MiAwIFJdCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9EZXN0cyA8PAogIC9OYW1lcyBbCl0KPj4KPj4KZW5kb2JqCjUgMCBvYmoK',
  'PDwKL0ZpbHRlciAvU3RhbmRhcmQKL1YgNAovTGVuZ3RoIDEyOAovQ0YgPDwKL1N0ZENGIDw8Ci9BdXRoRXZlbnQgL0RvY09w',
  'ZW4KL0NGTSAvQUVTVjIKL0xlbmd0aCAxNgo+Pgo+PgovU3RtRiAvU3RkQ0YKL1N0ckYgL1N0ZENGCi9SIDQKL08gPDBlNTIy',
  'OTI1YTNlNGU4NzRjM2NmYWNiZWY1MTFhNzNhYzRlYzJiZDg2NWRjZDNkNDYyNzYxNDkxN2FiZmQ3ZTQ+Ci9VIDxmZjZlNDg4',
  'YzMzYjY5ZmMxMWFkM2RlNzMyNWVhMThlOTAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPgovUCAtMzkwNAo+Pgpl',
  'bmRvYmoKeHJlZgowIDE4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMjExMyAwMDAwMCBuIAowMDAwMDAyMTc3IDAwMDAw',
  'IG4gCjAwMDAwMDIwMzQgMDAwMDAgbiAKMDAwMDAwMTIxNSAwMDAwMCBuIAowMDAwMDAyMjI0IDAwMDAwIG4gCjAwMDAwMDAy',
  'MzggMDAwMDAgbiAKMDAwMDAwMDEzMSAwMDAwMCBuIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDExMTggMDAwMDAgbiAK',
  'MDAwMDAwMDY2NSAwMDAwMCBuIAowMDAwMDAwNTU3IDAwMDAwIG4gCjAwMDAwMDA0MzggMDAwMDAgbiAKMDAwMDAwMTA0MiAw',
  'MDAwMCBuIAowMDAwMDAwODY2IDAwMDAwIG4gCjAwMDAwMDA5MTkgMDAwMDAgbiAKMDAwMDAwMDk3MiAwMDAwMCBuIAowMDAw',
  'MDAxMjM2IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgMTgKL1Jvb3QgMyAwIFIKL0luZm8gMTMgMCBSCi9JRCBbPDkxNmE5',
  'NjE1OGRhNzBlMmUxYjdmMWM1MTg0NWUxYzk4PiA8OTE2YTk2MTU4ZGE3MGUyZTFiN2YxYzUxODQ1ZTFjOTg+XQovRW5jcnlw',
  'dCA1IDAgUgo+PgpzdGFydHhyZWYKMjUyNgolJUVPRgo=',
].join('');

const open = async (data: Uint8Array) => {
  const task = getDocument({ data, verbosity: VerbosityLevel.ERRORS });
  try {
    return await task.promise.then(
      () => null,
      (error: unknown) => pdfFailure(error),
    );
  } finally {
    await task.destroy();
  }
};

// Drawing needs a browser: e2e/console.import.spec.ts.
describe('PDF files of a menu', () => {
  it('tells a locked file from a broken one, with the library itself', async () => {
    expect(await open(Uint8Array.from(Buffer.from(LOCKED, 'base64')))).toBe('locked');
    expect(await open(new TextEncoder().encode('not a PDF at all'))).toBe('unreadable');
    expect(pdfFailure('anything else')).toBe('unreadable');
  });

  it('asks for the files that the build puts there, of the installed version', () => {
    const installed = fileURLToPath(new URL('../../node_modules/pdfjs-dist/', import.meta.url));
    const { version: packaged } = JSON.parse(readFileSync(`${installed}package.json`, 'utf8')) as {
      version: string;
    };
    // The library's own number and the folder's name (scripts/pdfjs-assets.mjs) must be the same.
    expect(version).toBe(packaged);
    const { workerSrc, ...folders } = pdfAssets(version);
    expect(existsSync(`${installed}legacy/build/${workerSrc.split('/').at(-1) ?? ''}`)).toBe(true);
    for (const folder of Object.values(folders)) {
      expect(folder.startsWith(`/pdfjs/${packaged}/`) && folder.endsWith('/')).toBe(true);
      expect(existsSync(`${installed}${folder.split('/').at(-2) ?? ''}`), folder).toBe(true);
    }
  });
});
