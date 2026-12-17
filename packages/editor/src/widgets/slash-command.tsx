import {
  useEditorEventCallback,
  useEditorState,
} from "@handlewithcare/react-prosemirror";
import { setBlockType } from "prosemirror-commands";
import { wrapInList } from "prosemirror-schema-list";
import type { EditorState, Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";

import {
  Code,
  ListBullets,
  ListChecks,
  ListNumbers,
  Minus,
  Quotes,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextT,
} from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import { schema } from "../note/schema";
import { createTaskItemAttrs } from "../tasks";
import {
  type SlashCommandConfig,
  useSlashCommandConfig,
} from "./slash-command-context";
import { filterSlashCommands } from "./slash-command-filter";
import { useFloatingPopup } from "./use-floating-popup";
import { useListKeyboard } from "./use-list-keyboard";

// ---------------------------------------------------------------------------
// Slash command items
// ---------------------------------------------------------------------------
interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  keywords: readonly string[];
  badge?: string;
  action: (view: EditorView, from: number, to: number) => void;
}

function clearSlashAndRun(
  view: EditorView,
  from: number,
  to: number,
  command: (
    state: EditorState,
    dispatch?: (tr: Transaction) => void,
  ) => boolean,
) {
  const tr = view.state.tr.delete(from, to);
  view.dispatch(tr);
  command(view.state, (tr) => view.dispatch(tr));
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "paragraph",
    label: "Text",
    description: "Plain text",
    icon: TextT,
    keywords: ["text", "paragraph", "plain"],
    action(view, from, to) {
      clearSlashAndRun(view, from, to, setBlockType(schema.nodes.paragraph));
    },
  },
  {
    id: "heading1",
    label: "Heading 1",
    description: "Large heading",
    icon: TextHOne,
    keywords: ["heading", "h1", "title", "large"],
    action(view, from, to) {
      clearSlashAndRun(
        view,
        from,
        to,
        setBlockType(schema.nodes.heading, { level: 1 }),
      );
    },
  },
  {
    id: "heading2",
    label: "Heading 2",
    description: "Medium heading",
    icon: TextHTwo,
    keywords: ["heading", "h2", "subtitle", "medium"],
    action(view, from, to) {
      clearSlashAndRun(
        view,
        from,
        to,
        setBlockType(schema.nodes.heading, { level: 2 }),
      );
    },
  },
  {
    id: "heading3",
    label: "Heading 3",
    description: "Small heading",
    icon: TextHThree,
    keywords: ["heading", "h3", "small"],
    action(view, from, to) {
      clearSlashAndRun(
        view,
        from,
        to,
        setBlockType(schema.nodes.heading, { level: 3 }),
      );
    },
  },
  {
    id: "bulletList",
    label: "Bullet List",
    description: "Unordered list",
    icon: ListBullets,
    keywords: ["bullet", "list", "unordered", "ul"],
    action(view, from, to) {
      clearSlashAndRun(view, from, to, wrapInList(schema.nodes.bulletList));
    },
  },
  {
    id: "orderedList",
    label: "Numbered List",
    description: "Ordered list",
    icon: ListNumbers,
    keywords: ["numbered", "list", "ordered", "ol"],
    action(view, from, to) {
      clearSlashAndRun(view, from, to, wrapInList(schema.nodes.orderedList));
    },
  },
  {
    id: "taskList",
    label: "Task List",
    description: "List with checkboxes",
    icon: ListChecks,
    keywords: ["task", "todo", "checkbox", "check"],
    action(view, from, to) {
      const tr = view.state.tr.delete(from, to);
      view.dispatch(tr);
      const taskItem = schema.nodes.taskItem.create(
        createTaskItemAttrs(false),
        schema.nodes.paragraph.create(),
      );
      const taskList = schema.nodes.taskList.create(null, taskItem);
      const { $from } = view.state.selection;
      const blockStart = $from.start($from.depth) - 1;
      const blockEnd = $from.end($from.depth) + 1;
      view.dispatch(view.state.tr.replaceWith(blockStart, blockEnd, taskList));
    },
  },
  {
    id: "blockquote",
    label: "Quote",
    description: "Block quote",
    icon: Quotes,
    keywords: ["quote", "blockquote", "callout"],
    action(view, from, to) {
      clearSlashAndRun(view, from, to, (state, dispatch) => {
        const { $from, $to } = state.selection;
        const range = $from.blockRange($to);
        if (!range) return false;
        if (dispatch) {
          const tr = state.tr.wrap(range, [{ type: schema.nodes.blockquote }]);
          dispatch(tr);
        }
        return true;
      });
    },
  },
  {
    id: "codeBlock",
    label: "Code Block",
    description: "Code with syntax highlighting",
    icon: Code,
    keywords: ["code", "pre", "block", "snippet"],
    action(view, from, to) {
      clearSlashAndRun(view, from, to, setBlockType(schema.nodes.codeBlock));
    },
  },
  {
    id: "horizontalRule",
    label: "Divider",
    description: "Horizontal rule",
    icon: Minus,
    keywords: ["divider", "horizontal", "rule", "line", "hr"],
    action(view, from, to) {
      const tr = view.state.tr.delete(from, to);
      view.dispatch(tr);
      const hr = schema.nodes.horizontalRule.create();
      const paragraph = schema.nodes.paragraph.create();
      const { $from } = view.state.selection;
      const blockStart = $from.start($from.depth) - 1;
      const blockEnd = $from.end($from.depth) + 1;
      view.dispatch(
        view.state.tr.replaceWith(blockStart, blockEnd, [hr, paragraph]),
      );
    },
  },
];

// ---------------------------------------------------------------------------
// Derive slash command state from EditorState (no plugin needed)
// ---------------------------------------------------------------------------
interface SlashCommandState {
  query: string;
  from: number;
  to: number;
}

function findSlashCommand(state: EditorState): SlashCommandState | null {
  const { $from } = state.selection;
  if (!state.selection.empty) return null;

  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    "\ufffc",
  );

  const slashIndex = textBefore.lastIndexOf("/");
  if (slashIndex === -1) return null;
  if (slashIndex > 0 && !/\s/.test(textBefore[slashIndex - 1])) return null;

  const query = textBefore.slice(slashIndex + 1);
  if (/\s/.test(query)) return null;

  const from = $from.start() + slashIndex;
  const to = $from.pos;

  return { query, from, to };
}

/** Commandes du menu, traduites et complétées par l'application. */
export function resolveSlashCommands(
  config: SlashCommandConfig | null,
): SlashCommandItem[] {
  const extra: SlashCommandItem[] = (config?.extra ?? []).map((item) => ({
    id: item.id,
    label: item.label,
    description: "",
    icon: item.icon,
    keywords: item.keywords,
    badge: item.badge,
    action(view, from, to) {
      view.dispatch(view.state.tr.delete(from, to));
      item.run(view);
    },
  }));
  const builtIn = SLASH_COMMANDS.map((item) => {
    const text = config?.text?.[item.id];
    return text
      ? {
          ...item,
          label: text.label,
          keywords: [...item.keywords, ...(text.keywords ?? [])],
        }
      : item;
  });
  return [...extra, ...builtIn];
}

// ---------------------------------------------------------------------------
// React component
// ---------------------------------------------------------------------------
export function SlashCommandMenu() {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissedFrom, setDismissedFrom] = useState<number | null>(null);

  const config = useSlashCommandConfig();
  const commands = useMemo(() => resolveSlashCommands(config), [config]);
  const editorState = useEditorState();
  const slashState = editorState ? findSlashCommand(editorState) : null;

  const dismissed = slashState !== null && dismissedFrom === slashState.from;
  const active = slashState !== null && !dismissed;
  const items = active ? filterSlashCommands(slashState.query, commands) : [];

  if (!active && selectedIndex !== 0) {
    setSelectedIndex(0);
  }
  if (slashState === null && dismissedFrom !== null) {
    setDismissedFrom(null);
  }

  const executeCommand = useEditorEventCallback(
    (view, item: SlashCommandItem) => {
      if (!view || !slashState) return;
      setDismissedFrom(slashState.from);
      item.action(view, slashState.from, slashState.to);
      view.focus();
    },
  );

  useListKeyboard({
    active,
    items,
    selectedIndex,
    setSelectedIndex,
    onDismiss: () => {
      if (slashState) {
        setDismissedFrom(slashState.from);
      }
    },
    onChoose: executeCommand,
  });

  const popupRef = useFloatingPopup(
    active && items.length > 0 ? slashState.from : null,
  );

  if (!active || items.length === 0) return null;

  return createPortal(
    <div
      ref={popupRef}
      data-editor-escape-consumer
      className={cn([
        "absolute z-50 max-h-64 w-[224px]",
        "bg-popover text-popover-foreground ring-border overflow-y-auto rounded-[1rem] p-1 ring-1",
        "text-sm shadow-lg",
      ])}
      style={{ top: 0, left: 0 }}
    >
      <div className="text-muted-foreground px-2 pb-0.5 text-[10px] font-semibold tracking-wide uppercase select-none">
        {config?.heading ?? "Commands"}
      </div>
      <div className="space-y-0.5">
        {items.map((item, index) => (
          <button
            key={item.id}
            className={cn([
              "flex h-8 w-full items-center gap-1.5 rounded-xl px-2 text-left",
              "cursor-pointer border-none bg-transparent transition-colors outline-none",
              index === selectedIndex && "bg-muted",
            ])}
            onClick={() => executeCommand(item)}
            onMouseEnter={() => setSelectedIndex(index)}
          >
            <span className="text-muted-foreground flex size-4 shrink-0 items-center justify-center">
              <item.icon className="size-4" />
            </span>
            <span className="text-popover-foreground min-w-0 flex-1 truncate text-sm leading-4">
              {item.label}
            </span>
            {item.badge ? (
              <span className="bg-accent text-accent-foreground rounded-md px-1.5 text-[11px]">
                {item.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
