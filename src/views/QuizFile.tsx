import { useEffect, useState } from "react";
import EmptyState from "../components/EmptyState.tsx";
import Quiz from "../components/Quiz.tsx";
import { useFileChange } from "../lib/library.ts";
import { parseQuiz, type Quiz as QuizData } from "../lib/quiz.ts";

export default function QuizFile({ path, onerror }: { path: string; onerror: (error: unknown) => void }) {
  /** Undefined until the file has loaded, null when it doesn't hold a quiz. */
  const [quiz, setQuiz] = useState<QuizData | null>();
  const [text, setText] = useState<string | null>(null);

  async function load() {
    try {
      const next = await window.smrt.readQuiz(path);
      if (next === text) return;
      const parsed = parseQuiz(next);
      setText(next);
      setQuiz(parsed && { title: path.split(/[\\/]/).pop()?.replace(/\.quiz$/i, ""), ...parsed });
    } catch (error) {
      onerror(error);
    }
  }

  // Remounted with a key whenever the file changes.
  useEffect(() => void load(), []);
  // An agent rewrote it, which starts the quiz over.
  useFileChange([path], load);

  return (
    <div className="absolute inset-0 overflow-auto bg-background">
      {quiz ? (
        <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-5 py-8 sm:px-10 sm:py-14">
          <Quiz key={text} quiz={quiz} />
        </div>
      ) : (
        quiz === null && (
          <EmptyState icon="checklist" title="This quiz can't be shown" description="Its questions aren't in a form Smrt understands." />
        )
      )}
    </div>
  );
}
