import React from 'react';

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  onChange: (val: number) => void;
}

export const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  unit = '',
  onChange,
}) => {
  const isChanged = Math.abs(value - defaultValue) > 0.001;
  const formatted = step < 1 ? value.toFixed(step <= 0.05 ? 2 : 1) : String(Math.round(value));
  const prefix = value > 0 && min < 0 ? '+' : '';

  const reset = () => onChange(defaultValue);

  return (
    <div className="slider-row">
      <div className="slider-header">
        <span className="slider-label" onDoubleClick={reset} title="Double-click to reset">
          {label}
        </span>
        <span
          className={`slider-value ${isChanged ? 'changed' : ''}`}
          onDoubleClick={reset}
          title="Double-click to reset"
        >
          {prefix}
          {formatted}
          {unit}
        </span>
      </div>
      <input
        type="range"
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={reset}
      />
    </div>
  );
};
