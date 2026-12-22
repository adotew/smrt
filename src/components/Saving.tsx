import { useEffect, useRef } from "react";
import { flushAll, hasUnsaved, useSaving } from "../lib/saver.ts";
import { Button } from "./ui/button.tsx";

/**
 * Says when changes aren't being saved, and asks which version to keep when a file changed elsewhere while it was edited
 * here. Browsers also ask before the page closes with unsaved changes.
 */
export default function Saving() {
  const { problem, conflict } = useSaving();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    function onbeforeunload(event: BeforeUnloadEvent) {
      flushAll();
      // Electron would refuse to close without asking anything.
      if (!window.smrt.desktop && hasUnsaved()) event.preventDefault();
    }
    // Phones close pages in the background without asking.
    const onvisibilitychange = () => flushAll();
    window.addEventListener("beforeunload", onbeforeunload);
    window.addEventListener("online", flushAll);
    document.addEventListener("visibilitychange", onvisibilitychange);
    return () => {
      window.removeEventListener("beforeunload", onbeforeunload);
      window.removeEventListener("online", flushAll);
      document.removeEventListener("visibilitychange", onvisibilitychange);
    };
  }, []);

  useEffect(() => {
    if (conflict) dialog.current!.showModal();
  }, [conflict]);

  return (
    <>
      {problem && (
        <div className="not-saved floating" role="status">
          {problem === "retrying" ? "Not Saved. Trying Again…" : "Not Saved"}
        </div>
      )}
      <dialog
        ref={dialog}
        onClose={(event) => {
          const { returnValue } = event.currentTarget;
          event.currentTarget.returnValue = "";
          if (returnValue === "mine" || returnValue === "theirs") conflict?.choose(returnValue);
          // Escape answers nothing, and the file can't be saved without an answer.
          else if (conflict) event.currentTarget.showModal();
        }}
      >
        <form method="dialog">
          <h2>“{conflict?.name}” was changed elsewhere</h2>
          <p>
            Another device or an agent changed it while you were editing it here. Keep your version, or use the other one? The
            one you don’t choose is lost.
          </p>
          <div className="buttons">
            <Button type="submit" size="sm" value="mine">
              Keep My Version
            </Button>
            <Button type="submit" variant="ghost" size="sm" value="theirs">
              Use the Other One
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
