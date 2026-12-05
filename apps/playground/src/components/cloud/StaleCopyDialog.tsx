import React from "react";
import { PlanDiffDialog } from "../modals/PlanDiffDialog";
import type { StaleCopyChoice, StaleCopyPrompt, StaleCopyReason } from "../../hooks/useRoomSync";

export interface StaleCopyDialogProps {
  prompt: StaleCopyPrompt;
  onChoose: (choice: StaleCopyChoice) => void;
}

/** What "Keep my changes" does with a copy held as older, or of unknown origin: its listed task changes only. */
const KEEP_LISTED =
  "Apply the changes listed here to the latest cloud copy, for everyone, including removing tasks. Everything else in the cloud stays as it is.";

const COPY: Record<StaleCopyReason, { title: string; intro: string; listTitle: string; keep: string }> = {
  "older-copy": {
    title: "Your copy is older than the cloud copy",
    intro:
      "Saving the copy on this device would undo work that is already in the cloud, so it was not saved. These are the tasks where your copy is different from the last cloud copy this device synced:",
    listTitle: "Tasks that differ from the last cloud copy this device synced",
    keep: KEEP_LISTED
  },
  "both-changed": {
    title: "The cloud copy changed since you last synced",
    intro:
      "Someone changed this board in the cloud, and you also have changes that are not in the cloud yet. These are your changes:",
    listTitle: "Your changes",
    // Changes made on top of a known cloud state merge like any edit, settings included.
    keep: "Apply your changes to the latest cloud copy, for everyone, including removing tasks. Changes others made in the cloud stay."
  },
  "unknown-base": {
    title: "This device has a different copy of this board",
    intro:
      "The copy on this device is not the same as the cloud copy, and it is not clear which one is newer. These are the tasks where your copy is different:",
    listTitle: "Tasks that differ from the cloud",
    keep: KEEP_LISTED
  }
};

/** An older copy whose starting point in the room is unknown: listed against the cloud copy. */
const OLDER_COPY_FROM_CLOUD = {
  ...COPY["older-copy"],
  intro:
    "Saving the copy on this device would undo work that is already in the cloud, so it was not saved. These are the tasks where your copy is different from the cloud copy:",
  listTitle: "Tasks that differ from the cloud"
};

const LABELS: Record<StaleCopyReason, { added: string; modified: string; removed: string }> = {
  "older-copy": { added: "Only in your copy", modified: "Different in your copy", removed: "Missing from your copy" },
  "both-changed": { added: "Added by you", modified: "Changed by you", removed: "Removed by you" },
  "unknown-base": { added: "Only in your copy", modified: "Different in your copy", removed: "Missing from your copy" }
};

/**
 * Asks what to do with a copy of a cloud room that was held back from the cloud: lists only
 * the tasks that differ, then offers to use the cloud copy, keep these changes, or decide later.
 */
export const StaleCopyDialog: React.FC<StaleCopyDialogProps> = ({ prompt, onChoose }) => {
  // An older copy is listed against the last cloud copy this device synced (its merge base) when
  // that is known, else against the cloud copy: say which, so the list reads true.
  const copy = prompt.reason === "older-copy" && prompt.listedFrom === "cloud" ? OLDER_COPY_FROM_CLOUD : COPY[prompt.reason];
  return (
    <PlanDiffDialog
      title={copy.title}
      intro={<p style={{ margin: 0 }}>{copy.intro}</p>}
      listTitle={copy.listTitle}
      diff={prompt.diff}
      labels={LABELS[prompt.reason]}
      order={["removed", "modified", "added"]}
      emptyText="No task is different. Only other parts of the plan differ (settings, people or notes)."
      onClose={() => onChoose("cancel")}
      initialActionId="cloud"
      actions={[
        {
          id: "cloud",
          label: "Use the cloud copy",
          description: "Discard the changes on this device and load the cloud copy. Your copy is kept in Version History.",
          tone: "primary",
          onSelect: () => onChoose("cloud")
        },
        {
          id: "mine",
          label: "Keep my changes",
          description: copy.keep,
          onSelect: () => onChoose("mine")
        },
        {
          id: "cancel",
          label: "Cancel",
          description: "Decide later. Nothing is saved to the cloud until you choose.",
          onSelect: () => onChoose("cancel")
        }
      ]}
    />
  );
};
