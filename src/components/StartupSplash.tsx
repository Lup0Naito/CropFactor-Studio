import React, { useCallback, useEffect, useRef, useState } from 'react';

interface StartupSplashProps {
  version: string;
  onComplete: () => void;
}

export const StartupSplash: React.FC<StartupSplashProps> = ({ version, onComplete }) => {
  const [exiting, setExiting] = useState(false);
  const completedRef = useRef(false);
  const skippingRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const finishNow = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    clearTimers();
    onComplete();
  }, [clearTimers, onComplete]);

  const triggerSkip = useCallback(() => {
    if (skippingRef.current || completedRef.current) return;
    skippingRef.current = true;
    clearTimers();
    setExiting(true);
    const t = window.setTimeout(finishNow, 420);
    timersRef.current.push(t);
  }, [clearTimers, finishNow]);

  useEffect(() => {
    const tExit = window.setTimeout(() => {
      skippingRef.current = true;
      setExiting(true);
    }, 1950);
    const tDone = window.setTimeout(finishNow, 2450);
    timersRef.current.push(tExit, tDone);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        if (e.key === ' ') e.preventDefault();
        triggerSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimers();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [clearTimers, finishNow, triggerSkip]);

  return (
    <div
      className={`startup-splash ${exiting ? 'exiting' : ''}`}
      onClick={triggerSkip}
      role="dialog"
      aria-label="Cropfactor Studio Startup Splash"
    >
      <div className="splash-glow" aria-hidden="true" />
      <div className="splash-vf-corner tl" aria-hidden="true" />
      <div className="splash-vf-corner tr" aria-hidden="true" />
      <div className="splash-vf-corner bl" aria-hidden="true" />
      <div className="splash-vf-corner br" aria-hidden="true" />

      <div className="splash-center">
        <div className="splash-emblem" aria-hidden="true">
          <div className="splash-ring" />
          <svg
            className="splash-aperture"
            viewBox="0 0 120 120"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <circle cx="60" cy="60" r="50" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />
            <circle cx="60" cy="60" r="42" stroke="currentColor" strokeWidth="2" opacity="0.85" />
            {/* 6 precision aperture blades */}
            <path d="M60 18 L76 47 L48 47 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <path d="M96.4 39 L84 69 L70 44 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <path d="M96.4 81 L65 81 L79 56 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <path d="M60 102 L44 73 L72 73 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <path d="M23.6 81 L36 51 L50 76 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <path d="M23.6 39 L55 39 L41 64 Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            <circle cx="60" cy="60" r="10.5" stroke="currentColor" strokeWidth="1.8" opacity="0.95" />
          </svg>
        </div>

        <h1 className="splash-title">Cropfactor Studio</h1>
        <div className="splash-subtitle">Cropped Sensor AI Enhanced Dark Room</div>
        <div className="splash-version">v{version}</div>

        <div className="splash-bar" aria-hidden="true">
          <div className="splash-bar-fill" />
        </div>
      </div>

      <div className="splash-hint">Click or press any key to skip</div>
    </div>
  );
};
