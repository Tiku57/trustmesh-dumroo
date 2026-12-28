import React from 'react';
import {
  CircleStop,
  Play,
  ShieldAlert,
  TriangleAlert,
  Users,
} from 'lucide-react';
import type { ScenarioType } from '../../shared/types.js';

interface ActionBarProps {
  busyAction: string | null;
  isRunActive: boolean;
  stepMode: boolean;
  onToggleStepMode: (checked: boolean) => void;
  onRunScenario: (scenarioType: ScenarioType) => void;
  onStopRun: () => void;
}

export function ActionBar({
  busyAction,
  isRunActive,
  stepMode,
  onToggleStepMode,
  onRunScenario,
  onStopRun,
}: ActionBarProps) {
  const isBusy = busyAction !== null;

  return (
    <div className="action-bar-sticky">
      <div
        className="action-bar-inner"
        role="toolbar"
        aria-label="Mission control scenario and stop actions"
      >
        <div className="action-group">
          <button
            type="button"
            className="btn btn-primary"
            disabled={isBusy}
            onClick={() => onRunScenario('verified_report')}
          >
            <Play size={15} aria-hidden="true" />
            <span>Run verified report</span>
          </button>

          <span className="action-sep" aria-hidden="true" />

          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={() => onRunScenario('impersonation')}
          >
            <ShieldAlert size={15} aria-hidden="true" />
            <span>Impersonation</span>
          </button>

          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={() => onRunScenario('fake_reviews')}
          >
            <Users size={15} aria-hidden="true" />
            <span>Fake reviews</span>
          </button>

          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={() => onRunScenario('bad_work')}
          >
            <TriangleAlert size={15} aria-hidden="true" />
            <span>Bad work</span>
          </button>
        </div>

        <div className="action-group">
          <label className="step-toggle" htmlFor="step-mode-checkbox">
            <input
              id="step-mode-checkbox"
              type="checkbox"
              checked={stepMode}
              onChange={(e) => onToggleStepMode(e.target.checked)}
            />
            <span>Step through handoffs</span>
          </label>

          <div className="stop-control-wrap">
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={!isRunActive || busyAction === 'stop'}
              aria-describedby="stop-run-reason"
              onClick={onStopRun}
            >
              <CircleStop size={15} aria-hidden="true" />
              <span>Stop run</span>
            </button>
            <span id="stop-run-reason" className="stop-hint">
              {isRunActive ? 'Active run — stops immediately' : 'Available during an active run.'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
