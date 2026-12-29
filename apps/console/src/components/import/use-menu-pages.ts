'use client';

import { type Dispatch, useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { IMPORT_MAX_PAGES } from '@radd/shared';

import {
  csvPageCount,
  type FileProblem,
  type MenuPage,
  menuFileKind,
  type PagesAction,
  pagesReducer,
  pageTotal,
  pdfPageName,
} from '@/lib/import-pages';
import { readPicture } from '@/lib/page-picture';
import { drawPdf } from '@/lib/pdf-pages';
import { requestKey } from '@/lib/request-key';

/** Why a chosen file, or some of it, is not in the list. */
export interface FileNote {
  name: string;
  problem: FileProblem;
  /** Pages left out, or that could not be drawn. */
  count?: number;
  pages?: number[];
  limitMb?: number;
}

/** What is being opened, for the words beside the buttons. */
export interface Opening {
  name: string;
  /** Of a PDF: the page being drawn, and how many there are. */
  page?: number;
  total?: number;
}

export interface MenuPages {
  pages: readonly MenuPage[];
  dispatch: Dispatch<PagesAction>;
  /** Opens files one after another and adds their pages at the end. */
  add: (files: readonly File[]) => Promise<void>;
  opening: Opening | null;
  notes: readonly FileNote[];
  dismissNotes: () => void;
}

/**
 * The pages an owner puts together (P6-T03.a). They live in this browser tab only, until the import is
 * started: photos and drawn PDF pages, one after another, since a phone cannot open several at once.
 */
export function useMenuPages(): MenuPages {
  const [pages, change] = useReducer(pagesReducer, []);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [notes, setNotes] = useState<readonly FileNote[]>([]);
  const thumbs = useRef(new Map<string, string>());
  const leaving = useRef<AbortController | null>(null);

  const forgetThumbs = useCallback((ids: Iterable<string>) => {
    for (const id of [...ids]) {
      const url = thumbs.current.get(id);
      if (url) URL.revokeObjectURL(url);
      thumbs.current.delete(id);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    const shown = thumbs.current;
    return () => {
      controller.abort();
      for (const url of shown.values()) URL.revokeObjectURL(url);
      shown.clear();
    };
  }, []);

  const dispatch = useCallback(
    (action: PagesAction) => {
      if (action.type === 'remove') forgetThumbs([action.id]);
      if (action.type === 'clear') forgetThumbs(thumbs.current.keys());
      change(action);
    },
    [forgetThumbs],
  );

  const add = async (files: readonly File[]) => {
    const signal = leaving.current?.signal;
    if (opening || files.length === 0 || !signal) return;
    let room = IMPORT_MAX_PAGES - pageTotal(pages);
    const found: FileNote[] = [];
    const leftOut = { name: '', count: 0 };
    const leaveOut = (name: string, count: number) => {
      if (leftOut.count === 0) leftOut.name = name;
      leftOut.count += count;
    };
    const put = (page: Pick<MenuPage, 'source' | 'file' | 'filename' | 'count' | 'thumb'>) => {
      const id = requestKey();
      if (page.thumb) thumbs.current.set(id, page.thumb);
      room -= page.count;
      change({ type: 'add', page: { ...page, id, turn: 0, upload: { status: 'waiting' } } });
    };

    setNotes([]);
    for (const file of files) {
      const { name } = file;
      setOpening({ name });
      const known = menuFileKind(file);
      if ('problem' in known) {
        found.push({ name, ...known });
        continue;
      }
      if (known.kind === 'table') {
        const count = csvPageCount(
          new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0))),
        );
        if (count === null) found.push({ name, problem: 'csvUnreadable' });
        else if (count > room) leaveOut(name, count);
        else put({ source: 'table', file, filename: name, count, thumb: null });
      } else if (known.kind === 'photo') {
        if (room === 0) {
          leaveOut(name, 1);
          continue;
        }
        const picture = await readPicture(file).catch(() => ({
          problem: 'unreadable' as const,
          thumb: null,
        }));
        if (picture.problem) found.push({ name, problem: picture.problem });
        else if (signal.aborted) URL.revokeObjectURL(picture.thumb);
        else put({ source: 'photo', file, filename: name, count: 1, thumb: picture.thumb });
      } else {
        const limit = room;
        let total = 0;
        const result = await drawPdf(file, {
          limit,
          signal,
          onOpen: (count) => {
            total = count;
            if (count > 0) setOpening({ name, page: 1, total });
          },
          onPage: ({ number, picture, thumb }) => {
            put({
              source: 'photo',
              file: picture,
              filename: pdfPageName(name, number),
              count: 1,
              thumb,
            });
            if (number < total) setOpening({ name, page: number + 1, total });
          },
        }).catch(() => ({ ok: false as const, failure: 'unreadable' as const }));
        if (!result.ok) {
          found.push({
            name,
            problem: result.failure === 'locked' ? 'pdfLocked' : 'pdfUnreadable',
          });
        } else {
          if (result.total > limit) leaveOut(name, result.total - limit);
          if (result.failed.length > 0) {
            found.push({
              name,
              problem: 'pdfPages',
              count: result.failed.length,
              pages: result.failed,
            });
          }
        }
      }
      if (signal.aborted) return;
    }
    if (leftOut.count > 0) found.push({ ...leftOut, problem: 'noRoom' });
    setNotes(found);
    setOpening(null);
  };

  return {
    pages,
    dispatch,
    add,
    opening,
    notes,
    dismissNotes: () => {
      setNotes([]);
    },
  };
}
