import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedMedia } from '../webui/src/clipboard.ts';

test('paste imports media files once and falls back to file items without treating text as media', () => {
  const image = new File(['picture'], 'image.png', { type: 'image/png' });
  const movie = new File(['movie'], 'clip.mp4');
  const text = new File(['text'], 'notes.txt', { type: 'text/plain' });
  const item = { kind: 'file', getAsFile: () => image };
  assert.deepEqual(pastedMedia({ files: [image, movie, text], items: [item] }), [image, movie]);
  assert.deepEqual(
    pastedMedia({
      files: [],
      items: [
        {
          kind: 'string',
          getAsFile: () => {
            throw new Error('text is not a file');
          },
        },
        item,
        { kind: 'file', getAsFile: () => null },
      ],
    }),
    [image],
  );
  assert.deepEqual(pastedMedia({ files: [], items: [] }), []);
});
