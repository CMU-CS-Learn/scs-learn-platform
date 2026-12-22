"use client";

import { useState } from "react";
import TopicLessonViewer, { type TopicLessonBlock } from "@/components/lesson/TopicLessonViewer";
import InstructorQuizEditor from "@/components/instructor/InstructorQuizEditor";
import BlockLessonEditor from "@/components/instructor/BlockLessonEditor";
import type { LessonBlockView, LessonType, QuestionView } from "@/lib/instructor/mock-data";

export default function BlockLessonViewer({
  courseCode,
  lessonId,
  onBlocksChange,
  blocks,
  lessonType,
  lessonTitle,
  onTitleChange,
  onQuestionSaved,
  onQuestionAdded,
  onQuestionDeleted,
}: {
  courseCode: string;
  lessonId: string;
  onBlocksChange: (update: (blocks: LessonBlockView[]) => LessonBlockView[]) => void;
  blocks: LessonBlockView[];
  lessonType: LessonType;
  lessonTitle: string;
  onTitleChange?: (title: string) => void;
  onQuestionSaved?: (question: QuestionView) => void;
  onQuestionAdded?: (question: QuestionView) => void;
  onQuestionDeleted?: (questionId: string) => void;
}) {
  const questionBlocks = blocks.filter((b) => b.kind === "question_group");
  const questionGroupId = questionBlocks.find((b) => b.questionGroupId)?.questionGroupId ?? null;
  const initialQuestions = questionBlocks.flatMap((block) => block.questions ?? []);
  const [questions, setQuestions] = useState(initialQuestions);

  const editor = (
    <BlockLessonEditor
      courseCode={courseCode}
      lessonId={lessonId}
      blocks={blocks}
      lessonTitle={lessonTitle}
      onTitleChange={onTitleChange}
      onBlocksChange={onBlocksChange}
    />
  );

  if (blocks.length === 0 && lessonType !== "quiz") return editor;

  if (lessonType === "external") {
    return <TopicLessonViewer blocks={blocks as TopicLessonBlock[]} lessonTitle={lessonTitle} onTitleChange={onTitleChange} />;
  }

  if (lessonType === "quiz" || questionBlocks.length > 0) {
    return (
      <InstructorQuizEditor
        courseCode={courseCode}
        lessonTitle={lessonTitle}
        onTitleChange={onTitleChange}
        questionGroupId={questionGroupId}
        questions={questions}
        onQuestionSaved={(updated) => {
          setQuestions((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
          onQuestionSaved?.(updated);
        }}
        onQuestionAdded={(added) => {
          setQuestions((prev) => [...prev, added]);
          onQuestionAdded?.(added);
        }}
        onQuestionDeleted={(questionId) => {
          setQuestions((prev) => prev.filter((q) => q.id !== questionId));
          onQuestionDeleted?.(questionId);
        }}
      />
    );
  }

  return editor;
}
