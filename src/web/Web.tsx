import { lazy, Suspense, useEffect, useState } from "react";
import type { Folder } from "../../electron/library.ts";
import BackupNotice from "../components/BackupNotice.tsx";
import EmptyState from "../components/EmptyState.tsx";
import FileIcon from "../components/FileIcon.tsx";
import Icon from "../components/Icon.tsx";
import MarkdownEditor from "../components/MarkdownEditor.tsx";
import Saving from "../components/Saving.tsx";
import SettingsDialog from "../components/SettingsDialog.tsx";
import { announceChanges, fileType, filesOf, followInvertPDFs, store, useLibrary } from "../lib/library.ts";
import Deck from "../views/Deck.tsx";
import Html from "../views/Html.tsx";
import QuizFile from "../views/QuizFile.tsx";

// pdf.js is large, so it loads with the first PDF.
const Reader = lazy(() => import("../views/Reader.tsx"));

const api = window.smrt;

/** The library path the hash names; empty for the library itself. */
const routeOf = () => decodeURIComponent(location.hash.slice(1));
const extension = /\.(md|cards|quiz|html|pdf)$/i;

function folderMap(folders: Folder[], map = new Map<string, Folder>()) {
  for (const folder of folders) {
    map.set(folder.path, folder);
    folderMap(folder.folders, map);
  }
  return map;
}

const showError = (error: unknown) => alert(error instanceof Error ? error.message : String(error));

/** The web app on phones: the library's folders as lists, and the files opened from them, for reading and studying. */
export default function Web() {
  const { library } = useLibrary();
  const [loaded, setLoaded] = useState(false);
  const [route, setRoute] = useState(routeOf);
  const [showingSettings, setShowingSettings] = useState(false);

  useEffect(() => {
    async function load() {
      store.set({ library: await api.listLibrary() });
      setLoaded(true);
    }
    load().catch(showError);
    const stopInverting = followInvertPDFs();
    const stopListening = api.on("libraryChanged", (paths) => {
      load().catch(() => {});
      announceChanges(paths);
    });
    const onpopstate = () => setRoute(routeOf());
    window.addEventListener("popstate", onpopstate);
    return () => {
      stopInverting();
      stopListening();
      window.removeEventListener("popstate", onpopstate);
    };
  }, []);

  const folders = folderMap(library);
  const folder = route ? folders.get(route) : undefined;
  const isFile = extension.test(route);
  // A parent missing from the tree is the library's own folder.
  const parent = route.slice(0, route.lastIndexOf("/"));
  const parentPath = folders.has(parent) ? parent : "";

  /** Opens a folder or file; the history keeps how deep in it is, so Back can return within the app. */
  function open(path: string) {
    history.pushState({ depth: (history.state?.depth ?? 0) + 1 }, "", `#${encodeURIComponent(path)}`);
    setRoute(path);
  }

  function back() {
    if (history.state?.depth > 0) return history.back();
    history.replaceState({ depth: 0 }, "", `#${encodeURIComponent(parentPath)}`);
    setRoute(parentPath);
  }

  const title = !route
    ? "Library"
    : isFile
      ? route.split("/").pop()!.replace(extension, "")
      : (folder?.name ?? "");

  return (
    <div className="web">
      <header className="web-bar">
        {route && (
          <button className="web-back" aria-label="Back" onClick={back}>
            <Icon name="chevronLeft" size={24} />
          </button>
        )}
        <h1>{title}</h1>
        {!route && (
          <button className="web-settings" onClick={() => setShowingSettings(true)}>
            Settings
          </button>
        )}
      </header>
      <main className="web-main">
        {isFile ? (
          <View key={route} path={route} onOpenFile={open} />
        ) : !loaded ? null : route && !folder ? (
          <EmptyState icon="folder" title="This folder isn't in the library" description="It may have been moved, renamed or deleted." />
        ) : (
          <FolderList folders={folder ? folder.folders : library} files={folder ? filesOf(folder) : []} onOpen={open} />
        )}
      </main>
      <Saving />
      <BackupNotice />
      <SettingsDialog open={showingSettings} onClose={() => setShowingSettings(false)} />
    </div>
  );
}

function View({ path, onOpenFile }: { path: string; onOpenFile: (path: string) => void }) {
  const type = fileType(path);
  if (type === "cards") return <Deck path={path} onerror={showError} />;
  if (type === "quiz") return <QuizFile path={path} onerror={showError} />;
  if (type === "md") return <MarkdownEditor path={path} editable={false} onOpenFile={onOpenFile} onerror={showError} />;
  if (type === "html") return <Html path={path} />;
  return (
    <Suspense>
      <Reader path={path} readOnly showingNotes={false} onerror={showError} />
    </Suspense>
  );
}

function FolderList({ folders, files, onOpen }: { folders: Folder[]; files: { name: string; path: string }[]; onOpen: (path: string) => void }) {
  if (!folders.length && !files.length) return <EmptyState icon="folder" title="This folder is empty" />;
  return (
    <div className="web-list">
      {[...folders, ...files].map((item) => (
        <button key={item.path} className="web-row" onClick={() => onOpen(item.path)}>
          {"folders" in item ? <Icon name="folder" size={22} /> : <FileIcon type={fileType(item.path)} size={22} />}
          <span className="web-row-name">{item.name.replace(extension, "")}</span>
          <Icon name="chevronRight" size={16} />
        </button>
      ))}
    </div>
  );
}
