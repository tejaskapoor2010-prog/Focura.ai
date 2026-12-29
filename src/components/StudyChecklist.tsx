import React, { useState } from 'react';
import { 
  CheckSquare, 
  Square, 
  Plus, 
  Trash2, 
  Edit2, 
  Check, 
  X, 
  RotateCcw, 
  Sparkles,
  BookOpen
} from 'lucide-react';
import { StudyChecklistItem, getStudyChecklist, saveStudyChecklist } from '../utils/storage';

export interface StudyChecklistProps {
  userId: string;
  onReadyClick?: () => void;
  disabled?: boolean;
}

export const StudyChecklist: React.FC<StudyChecklistProps> = ({
  userId,
  onReadyClick,
  disabled = false,
}) => {
  const [items, setItems] = useState<StudyChecklistItem[]>(() => getStudyChecklist(userId));
  const [newItemText, setNewItemText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const readyCount = items.filter((i) => i.isReady).length;
  const totalCount = items.length;
  const progressPct = totalCount > 0 ? Math.round((readyCount / totalCount) * 100) : 0;
  const allReady = totalCount > 0 && readyCount === totalCount;

  const updateItems = (newItems: StudyChecklistItem[]) => {
    setItems(newItems);
    saveStudyChecklist(userId, newItems);
  };

  const handleToggle = (id: string) => {
    if (disabled) return;
    const next = items.map((item) =>
      item.id === id ? { ...item, isReady: !item.isReady } : item
    );
    updateItems(next);
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemText.trim() || disabled) return;
    const newItem: StudyChecklistItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      text: newItemText.trim(),
      isReady: false,
      isDefault: false,
    };
    updateItems([...items, newItem]);
    setNewItemText('');
  };

  const handleDeleteItem = (id: string) => {
    if (disabled) return;
    const next = items.filter((item) => item.id !== id);
    updateItems(next);
  };

  const startEdit = (item: StudyChecklistItem) => {
    if (disabled) return;
    setEditingId(item.id);
    setEditText(item.text);
  };

  const saveEdit = (id: string) => {
    if (!editText.trim() || disabled) {
      setEditingId(null);
      return;
    }
    const next = items.map((item) =>
      item.id === id ? { ...item, text: editText.trim() } : item
    );
    updateItems(next);
    setEditingId(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
  };

  const handleUncheckAll = () => {
    if (disabled) return;
    const next = items.map((item) => ({ ...item, isReady: false }));
    updateItems(next);
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 flex flex-col h-full gap-3.5">
      {/* Header */}
      <div className="flex items-start sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] border border-white/10 text-white/80">
            <CheckSquare className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white tracking-tight">My Study Checklist</h3>
            <p className="text-xs text-zinc-400 truncate">Prepare your desk before starting</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {readyCount > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={handleUncheckAll}
              className="whitespace-nowrap shrink-0 h-7 px-2 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white text-[11px] font-medium text-zinc-400 transition-colors flex items-center gap-1"
              title="Uncheck all items to prepare for another study session"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          )}

          {/* Single-line progress badge */}
          <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-white">
            {readyCount} of {totalCount} ready
          </span>
        </div>
      </div>

      {/* Slim Progress Bar */}
      <div className="space-y-1.5">
        <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-white transition-all duration-300 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {allReady && (
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-200 font-medium pt-0.5">
            <Sparkles className="h-3.5 w-3.5 text-white shrink-0" />
            <span>Desk is fully prepared for uninterrupted focus.</span>
          </div>
        )}
      </div>

      {/* Checklist items list (clean flat hairline rows) */}
      <div className="flex-1 max-h-80 overflow-y-auto pr-1">
        {items.map((item) => {
          const isEditing = editingId === item.id;
          return (
            <div
              key={item.id}
              className="px-2 py-3 rounded-none border-b border-white/[0.06] last:border-b-0 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
            >
              {/* Checkbox & text */}
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleToggle(item.id)}
                  className="text-white hover:text-zinc-300 transition-colors shrink-0"
                  aria-label={item.isReady ? 'Mark as not ready' : 'Mark as ready'}
                >
                  {item.isReady ? (
                    <div className="flex h-[18px] w-[18px] items-center justify-center rounded bg-white text-black">
                      <Check className="h-3 w-3 stroke-[3]" />
                    </div>
                  ) : (
                    <div className="h-[18px] w-[18px] rounded border border-white/25 hover:border-white/70 transition-colors" />
                  )}
                </button>

                {isEditing ? (
                  <div className="flex items-center gap-1.5 flex-1">
                    <input
                      type="text"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      className="flex-1 h-7 rounded-md border border-white/25 bg-black/70 px-2.5 text-xs text-white focus:border-white/60 focus:outline-none font-sans"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => saveEdit(item.id)}
                      className="p-1.5 rounded-md bg-white text-black hover:bg-zinc-200"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={cancelEdit}
                      className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/10"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <span
                    onClick={() => handleToggle(item.id)}
                    className={`text-xs cursor-pointer select-none truncate ${
                      item.isReady ? 'line-through text-zinc-500' : 'text-zinc-200'
                    }`}
                  >
                    {item.text}
                  </span>
                )}
              </div>

              {/* Edit / Delete actions */}
              {!isEditing && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => startEdit(item)}
                    className="p-1.5 rounded-md text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
                    title="Edit item label"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleDeleteItem(item.id)}
                    className="p-1.5 rounded-md text-zinc-500 hover:text-red-400 hover:bg-white/10 transition-colors"
                    title="Delete item"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add Custom Checklist Item & Ready CTA anchored bottom */}
      <div className="mt-auto space-y-3 pt-3.5 border-t border-white/10">
        <form onSubmit={handleAddItem} className="flex gap-2">
          <input
            type="text"
            value={newItemText}
            onChange={(e) => setNewItemText(e.target.value)}
            placeholder="Add custom item (e.g. Formula sheet)..."
            disabled={disabled}
            className="flex-1 h-9 rounded-lg border border-white/10 bg-black/50 px-3 text-xs text-white placeholder-zinc-500 focus:border-white/50 focus:outline-none font-sans transition-colors"
          />
          <button
            type="submit"
            disabled={!newItemText.trim() || disabled}
            className="whitespace-nowrap shrink-0 h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white font-medium text-xs border border-white/10 flex items-center gap-1.5 transition-colors disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        </form>

        {onReadyClick && (
          <button
            type="button"
            disabled={disabled}
            onClick={onReadyClick}
            className="w-full h-9 px-4 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold text-xs transition-colors flex items-center justify-center gap-2"
          >
            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
            <span>Ready to Study</span>
          </button>
        )}
      </div>
    </div>
  );
};
