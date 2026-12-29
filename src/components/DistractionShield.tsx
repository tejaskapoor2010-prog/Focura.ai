/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Sparkles, 
  Play, 
  RotateCcw, 
  CheckCircle2, 
  ArrowRight,
  Brain,
  ShieldCheck,
  Heart
} from 'lucide-react';
import { soundscapes } from '../utils/soundscapes';
import { UserProfile } from '../types';

interface DistractionShieldProps {
  onLaunchStudySession: () => void;
  user?: UserProfile;
}

export const DistractionShield: React.FC<DistractionShieldProps> = ({
  onLaunchStudySession,
  user,
}) => {
  // Breathing exercise states: 'idle' | 'breathing' | 'completed'
  const [exerciseState, setExerciseState] = useState<'idle' | 'breathing' | 'completed'>('idle');
  const [secondsRemaining, setSecondsRemaining] = useState<number>(5);
  const [instruction, setInstruction] = useState<'Breathe In' | 'Breathe Out'>('Breathe In');
  const [animationProgress, setAnimationProgress] = useState<number>(0); // 0.0 to 1.0

  const intervalRef = useRef<any>(null);
  const startTimestampRef = useRef<number>(0);

  const startBreathingExercise = () => {
    setExerciseState('breathing');
    setSecondsRemaining(5);
    setInstruction('Breathe In');
    setAnimationProgress(0);
    startTimestampRef.current = Date.now();

    const TOTAL_DURATION_MS = 5000;

    intervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startTimestampRef.current;
      const progress = Math.min(1, elapsed / TOTAL_DURATION_MS);
      setAnimationProgress(progress);

      const remaining = Math.max(0, Math.ceil((TOTAL_DURATION_MS - elapsed) / 1000));
      setSecondsRemaining(remaining);

      // First 2.5 seconds: Breathe In (expanding)
      // Final 2.5 seconds: Breathe Out (contracting)
      if (progress < 0.5) {
        setInstruction('Breathe In');
      } else {
        setInstruction('Breathe Out');
      }

      if (progress >= 1) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
        setExerciseState('completed');
        try {
          soundscapes.playSessionSuccess();
        } catch {
          // Ignore
        }
      }
    }, 40); // 25fps smooth progress
  };

  const handleReset = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setExerciseState('idle');
    setSecondsRemaining(5);
    setInstruction('Breathe In');
    setAnimationProgress(0);
  };

  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  // Compute dynamic scale and glow for smooth circular breathing animation
  // Inhale (0 to 0.5): scale from 0.85 -> 1.30
  // Exhale (0.5 to 1.0): scale from 1.30 -> 0.85
  const circleScale = animationProgress <= 0.5
    ? 0.85 + (animationProgress / 0.5) * 0.45
    : 1.30 - ((animationProgress - 0.5) / 0.5) * 0.45;

  const circleOpacity = animationProgress <= 0.5
    ? 0.35 + (animationProgress / 0.5) * 0.45
    : 0.80 - ((animationProgress - 0.5) / 0.5) * 0.45;

  return (
    <div className="w-full max-w-[1600px] mx-auto px-5 md:px-8 lg:px-10 py-6 space-y-8">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-2xl border border-zinc-800 bg-zinc-950">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">
              FOCURA · ATTENTION RESET
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-white text-black">
              5-SECOND RESET
            </span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white mt-1">
            Distraction Shield
          </h1>
          <p className="text-xs text-zinc-400 mt-1 max-w-xl leading-relaxed">
            Take a quick 5-second mindful breath to reset mental chatter, dissolve study friction, and center your mind before getting back into flow.
          </p>
        </div>

        <button
          onClick={onLaunchStudySession}
          className="self-start sm:self-auto px-4 py-2 text-xs font-semibold rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-200 hover:text-white hover:border-zinc-500 transition-colors flex items-center gap-2"
        >
          <span>Return to Study Room</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Main Breathing Exercise Card */}
      <div className="rounded-3xl border border-zinc-800 bg-zinc-950 p-8 sm:p-12 text-center shadow-2xl relative overflow-hidden">
        {/* Subtle background glow effect */}
        <div className="absolute inset-0 bg-radial from-zinc-800/20 via-transparent to-transparent pointer-events-none" />

        {exerciseState === 'idle' && (
          <div className="space-y-8 py-6 relative z-10">
            {/* Idle Breathing Circle Graphic */}
            <div className="relative mx-auto h-48 w-48 flex items-center justify-center">
              <div className="absolute inset-0 rounded-full border border-dashed border-zinc-800 animate-spin-slow" />
              <div className="h-36 w-36 rounded-full border border-zinc-700 bg-zinc-900/60 flex flex-col items-center justify-center shadow-lg">
                <Brain className="h-8 w-8 text-white mb-1" />
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-zinc-300">
                  Ready
                </span>
              </div>
            </div>

            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-xl font-bold text-white">5-Second Breathing Reset</h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                A brief intentional breath recalibrates prefrontal focus and releases dopamine friction when feeling distracted.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                onClick={startBreathingExercise}
                className="w-full sm:w-auto py-3.5 px-8 rounded-2xl bg-white hover:bg-zinc-200 text-black text-sm font-extrabold transition-all shadow-xl hover:shadow-2xl flex items-center justify-center gap-2.5 active:scale-95"
              >
                <Play className="h-4 w-4 fill-black" />
                <span>Take a 5-Second Reset</span>
              </button>
              <button
                onClick={onLaunchStudySession}
                className="w-full sm:w-auto py-3.5 px-6 rounded-2xl border border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:text-white hover:border-zinc-700 text-xs font-semibold transition-all"
              >
                Go to Study Session
              </button>
            </div>
          </div>
        )}

        {exerciseState === 'breathing' && (
          <div className="space-y-8 py-6 relative z-10 animate-in fade-in zoom-in-95 duration-200">
            {/* Animated Circular Breathing Container */}
            <div className="relative mx-auto h-56 w-56 flex items-center justify-center">
              {/* Outer breathing aura */}
              <div 
                className="absolute inset-0 rounded-full bg-white/10 blur-xl transition-transform duration-75"
                style={{
                  transform: `scale(${circleScale * 1.15})`,
                  opacity: circleOpacity,
                }}
              />

              {/* Middle expanding ring */}
              <div 
                className="absolute inset-4 rounded-full border border-zinc-600 transition-transform duration-75"
                style={{
                  transform: `scale(${circleScale})`,
                }}
              />

              {/* Core Breathing Circle */}
              <div 
                className="h-36 w-36 rounded-full border-2 border-white bg-zinc-900/90 shadow-2xl flex flex-col items-center justify-center transition-transform duration-75"
                style={{
                  transform: `scale(${circleScale})`,
                }}
              >
                <span className="text-xs font-mono font-bold tracking-widest text-zinc-300 uppercase">
                  {instruction}
                </span>
                <span className="text-3xl font-black font-mono text-white mt-0.5">
                  {secondsRemaining}s
                </span>
              </div>
            </div>

            {/* Live Instruction Caption */}
            <div className="space-y-1">
              <div className="text-base font-bold text-white tracking-wide uppercase">
                {instruction === 'Breathe In' ? 'Deep Inhale Through Nose' : 'Smooth Controlled Exhale'}
              </div>
              <div className="text-xs font-mono text-zinc-400">
                {instruction === 'Breathe In' 
                  ? 'Feel your chest expand and posture align' 
                  : 'Let go of tension and clear the distractions'}
              </div>
            </div>

            {/* Cancel Button */}
            <div className="pt-2">
              <button
                onClick={handleReset}
                className="py-2 px-4 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white text-xs font-mono transition-colors inline-flex items-center gap-1.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        )}

        {exerciseState === 'completed' && (
          <div className="space-y-6 py-6 relative z-10 animate-in fade-in zoom-in-95 duration-300">
            {/* Completion Badge */}
            <div className="mx-auto h-24 w-24 rounded-full bg-white text-black flex items-center justify-center shadow-2xl">
              <CheckCircle2 className="h-12 w-12 text-black" />
            </div>

            <div className="space-y-2 max-w-md mx-auto">
              <div className="text-xs font-mono uppercase tracking-widest text-emerald-400 font-bold">
                Reset Complete
              </div>
              <h2 className="text-2xl font-black tracking-tight text-white">
                Great! You're ready to focus again.
              </h2>
              <p className="text-xs text-zinc-300 leading-relaxed">
                Your respiration has stabilized and cognitive working memory is refreshed. Return to your study session and stay in flow.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
              <button
                onClick={onLaunchStudySession}
                className="w-full sm:w-auto py-3.5 px-8 rounded-2xl bg-white hover:bg-zinc-200 text-black text-sm font-extrabold transition-all shadow-xl hover:shadow-2xl flex items-center justify-center gap-2 active:scale-95"
              >
                <span>Return to Study Session</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                onClick={startBreathingExercise}
                className="w-full sm:w-auto py-3.5 px-6 rounded-2xl border border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white hover:border-zinc-700 text-xs font-semibold transition-all flex items-center justify-center gap-2"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Take Another 5-Second Reset</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Helpful Mindful Habit Tips */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl border border-zinc-800 bg-zinc-950 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Heart className="h-4 w-4 text-white" />
            <span>Regulate Autonomic Tone</span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Controlled 5-second breathing immediately stimulates the vagus nerve, reducing restlessness and panic.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-zinc-800 bg-zinc-950 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <ShieldCheck className="h-4 w-4 text-white" />
            <span>Interrupt Impulse Loops</span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Taking 5 seconds pauses reflexive phone checking or opening new browser tabs before it becomes a distraction.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-zinc-800 bg-zinc-950 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Sparkles className="h-4 w-4 text-white" />
            <span>Instant Flow Re-entry</span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Short enough to perform right at your desk without disrupting your active Pomodoro or study session cadence.
          </p>
        </div>
      </div>
    </div>
  );
};
