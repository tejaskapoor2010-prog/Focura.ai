import React, { useState, useEffect } from 'react';
import { Clock, Coffee, Check, Compass, Bell, BellOff } from 'lucide-react';
import { 
  StudySettingsConfig, 
  getStudySessionSettings, 
  saveStudySessionSettings,
  PRESET_STUDY_TABS,
  PrimaryStudyTabConfig
} from '../utils/storage';

export interface StudySessionSettingsProps {
  userId: string;
  onSettingsChange: (settings: StudySettingsConfig) => void;
  primaryStudyTab?: PrimaryStudyTabConfig;
  onPrimaryStudyTabChange?: (tab: PrimaryStudyTabConfig) => void;
  disabled?: boolean;
}

const PRESETS: Array<{ study: number; breakMins: number; label: string; desc: string }> = [
  { study: 25, breakMins: 5, label: '25m + 5m', desc: 'Classic Pomodoro' },
  { study: 45, breakMins: 10, label: '45m + 10m', desc: 'School Period' },
  { study: 50, breakMins: 10, label: '50m + 10m', desc: 'Deep Flow (Recommended)' },
  { study: 90, breakMins: 15, label: '90m + 15m', desc: 'Ultradian Cycle' },
];

export const StudySessionSettings: React.FC<StudySessionSettingsProps> = ({
  userId,
  onSettingsChange,
  primaryStudyTab,
  onPrimaryStudyTabChange,
  disabled = false,
}) => {
  const [settings, setSettings] = useState<StudySettingsConfig>(() => getStudySessionSettings(userId));
  const [isCustom, setIsCustom] = useState<boolean>(() => {
    const s = getStudySessionSettings(userId);
    return !PRESETS.some((p) => p.study === s.studyMinutes && p.breakMins === s.breakMinutes);
  });
  const [customStudy, setCustomStudy] = useState<string>(() => String(settings.studyMinutes));
  const [customBreak, setCustomBreak] = useState<string>(() => String(settings.breakMinutes));

  // Derive active tab value from single-source-of-truth prop when provided
  const activeTabPresetId = primaryStudyTab
    ? (PRESET_STUDY_TABS.some((p) => p.id === primaryStudyTab.id) ? primaryStudyTab.id : 'custom')
    : (() => {
        const current = settings.primaryStudyTab || PRESET_STUDY_TABS[0].name;
        const match = PRESET_STUDY_TABS.find((p) => p.name === current);
        return match ? match.id : 'custom';
      })();

  const [customTabName, setCustomTabName] = useState<string>(() => {
    if (primaryStudyTab && !PRESET_STUDY_TABS.some((p) => p.id === primaryStudyTab.id)) {
      return primaryStudyTab.name;
    }
    const current = settings.primaryStudyTab || '';
    const match = PRESET_STUDY_TABS.find((p) => p.name === current);
    return match ? '' : current;
  });

  useEffect(() => {
    if (primaryStudyTab && !PRESET_STUDY_TABS.some((p) => p.id === primaryStudyTab.id)) {
      setCustomTabName(primaryStudyTab.name);
    }
  }, [primaryStudyTab]);

  useEffect(() => {
    onSettingsChange(settings);
  }, [settings, onSettingsChange]);

  const handleSelectPreset = (study: number, breakMins: number) => {
    if (disabled) return;
    setIsCustom(false);
    const updated: StudySettingsConfig = {
      ...settings,
      studyMinutes: study,
      breakMinutes: breakMins,
    };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    const s = Math.max(5, Math.min(180, parseInt(customStudy, 10) || 25));
    const b = Math.max(1, Math.min(60, parseInt(customBreak, 10) || 5));
    const updated: StudySettingsConfig = {
      ...settings,
      studyMinutes: s,
      breakMinutes: b,
    };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
  };

  const handleToggleAutoBreaks = () => {
    if (disabled) return;
    const updated: StudySettingsConfig = {
      ...settings,
      autoBreaksEnabled: !settings.autoBreaksEnabled,
    };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
  };

  const handleSelectPrimaryTab = (presetId: string) => {
    if (disabled) return;
    if (presetId === 'custom') {
      const resolvedName = customTabName.trim() || 'Custom Study Source';
      const customConfig: PrimaryStudyTabConfig = {
        id: 'custom_' + Date.now(),
        name: resolvedName,
        domain: resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com',
        isCustom: true,
      };
      const updated: StudySettingsConfig = { ...settings, primaryStudyTab: resolvedName };
      setSettings(updated);
      saveStudySessionSettings(userId, updated);
      onPrimaryStudyTabChange?.(customConfig);
      return;
    }

    const match = PRESET_STUDY_TABS.find((p) => p.id === presetId);
    if (!match) return;
    const updated: StudySettingsConfig = { ...settings, primaryStudyTab: match.name };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
    onPrimaryStudyTabChange?.(match);
  };

  const handleCustomTabChange = (name: string) => {
    setCustomTabName(name);
    const resolvedName = name.trim() || 'Custom Study Source';
    const updated: StudySettingsConfig = {
      ...settings,
      primaryStudyTab: resolvedName,
    };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
    onPrimaryStudyTabChange?.({
      id: primaryStudyTab && !PRESET_STUDY_TABS.some((p) => p.id === primaryStudyTab.id)
        ? primaryStudyTab.id
        : 'custom_' + Date.now(),
      name: resolvedName,
      domain: resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com',
      isCustom: true,
    });
  };

  const handleToggleTabAlert = () => {
    if (disabled) return;
    const updated: StudySettingsConfig = {
      ...settings,
      tabChangeAlertEnabled: !settings.tabChangeAlertEnabled,
    };
    setSettings(updated);
    saveStudySessionSettings(userId, updated);
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 flex flex-col h-full gap-3.5">
      {/* Header */}
      <div className="flex items-start sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] border border-white/10 text-white/80">
            <Clock className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white tracking-tight">Study Session Settings</h3>
            <p className="text-xs text-zinc-400 truncate">Session timing, primary tab & alert controls</p>
          </div>
        </div>

        {/* Selected Duration Pill */}
        <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-mono tabular-nums text-zinc-300">
          <span className="text-zinc-500">Selected:</span>
          <span className="font-semibold text-white">
            {settings.studyMinutes}m + {settings.breakMinutes}m
          </span>
        </span>
      </div>

      {/* Recommended Timings (Single row on desktop xl+) */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-zinc-400">
          Recommended timings
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 w-full">
          {PRESETS.map((preset) => {
            const isSelected = !isCustom && settings.studyMinutes === preset.study && settings.breakMinutes === preset.breakMins;
            return (
              <button
                key={preset.label}
                type="button"
                disabled={disabled}
                onClick={() => handleSelectPreset(preset.study, preset.breakMins)}
                className={`w-full px-3.5 py-2.5 rounded-lg border text-left transition-all duration-150 ${
                  isSelected
                    ? 'border-white/70 bg-white/[0.08] text-white'
                    : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:border-white/25 hover:bg-white/[0.04]'
                } disabled:opacity-50`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-semibold font-mono tabular-nums whitespace-nowrap ${isSelected ? 'text-white' : 'text-zinc-200'}`}>
                    {preset.label}
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-white shrink-0" />}
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                  {preset.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Duration Toggle & Form */}
      <div className="pt-3.5 border-t border-white/10 space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-zinc-200">Custom duration</span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setIsCustom(!isCustom)}
            className={`whitespace-nowrap shrink-0 h-7 px-2.5 rounded-lg border text-[11px] font-medium transition-colors ${
              isCustom
                ? 'bg-white text-black border-white font-semibold'
                : 'bg-white/[0.03] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white'
            }`}
          >
            {isCustom ? 'Using Custom' : 'Set Custom'}
          </button>
        </div>

        {isCustom && (
          <form onSubmit={handleApplyCustom} className="pt-1 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Study (min)
                </label>
                <input
                  type="number"
                  min="5"
                  max="180"
                  value={customStudy}
                  onChange={(e) => setCustomStudy(e.target.value)}
                  disabled={disabled}
                  className="w-full h-9 rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white font-mono tabular-nums focus:border-white/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Break (min)
                </label>
                <input
                  type="number"
                  min="1"
                  max="60"
                  value={customBreak}
                  onChange={(e) => setCustomBreak(e.target.value)}
                  disabled={disabled}
                  className="w-full h-9 rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white font-mono tabular-nums focus:border-white/60 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={disabled}
              className="h-8 px-3.5 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold text-xs transition-colors"
            >
              Save Custom Settings
            </button>
          </form>
        )}
      </div>

      {/* Compact Synced Primary Study Tab Selector */}
      <div className="pt-3 border-t border-white/10 space-y-2 w-full">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 w-full">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <label htmlFor="settings-primary-tab" className="text-xs font-medium text-zinc-200 whitespace-nowrap">
              Primary study tab
            </label>
          </div>

          <select
            id="settings-primary-tab"
            value={activeTabPresetId}
            disabled={disabled}
            onChange={(e) => handleSelectPrimaryTab(e.target.value)}
            className="h-8 w-full sm:w-64 rounded-lg border border-white/10 bg-black/50 px-3 text-xs text-zinc-200 focus:border-white/50 focus:outline-none disabled:opacity-50"
          >
            {PRESET_STUDY_TABS.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.name}
              </option>
            ))}
            <option value="custom">Custom source...</option>
          </select>
        </div>

        {activeTabPresetId === 'custom' && (
          <input
            type="text"
            value={customTabName}
            onChange={(e) => handleCustomTabChange(e.target.value)}
            placeholder="Enter custom study tab or resource title..."
            disabled={disabled}
            className="w-full h-8 px-3 rounded-lg border border-white/15 bg-black/60 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/60 transition-colors"
          />
        )}
      </div>

      {/* Alert & Break Toggles */}
      <div className="mt-auto pt-3.5 border-t border-white/10 space-y-3">
        {/* Tab Change Alert Toggle */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {settings.tabChangeAlertEnabled ? (
              <Bell className="h-4 w-4 text-white shrink-0" />
            ) : (
              <BellOff className="h-4 w-4 text-zinc-500 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium text-white">Tab change alert</div>
              <div className="text-[11px] text-zinc-400 truncate">
                Chime and alert when leaving your primary tab
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={handleToggleTabAlert}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none ${
              settings.tabChangeAlertEnabled ? 'bg-white' : 'bg-white/15'
            }`}
            aria-label="Toggle tab change alert"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                settings.tabChangeAlertEnabled ? 'translate-x-[18px] bg-black' : 'translate-x-[3px] bg-zinc-300'
              }`}
            />
          </button>
        </div>

        {/* Auto Breaks Toggle Control */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Coffee className={`h-4 w-4 shrink-0 ${settings.autoBreaksEnabled ? 'text-white' : 'text-zinc-500'}`} />
            <div className="min-w-0">
              <div className="text-xs font-medium text-white">Automatic break screen</div>
              <div className="text-[11px] text-zinc-400 truncate">
                Transition to a rest countdown after each block
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={handleToggleAutoBreaks}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none ${
              settings.autoBreaksEnabled ? 'bg-white' : 'bg-white/15'
            }`}
            aria-label="Toggle automatic breaks"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                settings.autoBreaksEnabled ? 'translate-x-[18px] bg-black' : 'translate-x-[3px] bg-zinc-300'
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
};
