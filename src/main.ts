import { refreshInstrumentLabels } from './workspace/sound-library.ts';
import { setupLibrary } from './library.ts';
import * as Blockly from 'blockly';
import { registerSW } from 'virtual:pwa-register';
import './styles/theme.css';
import './styles/dropdown-editors.css';
import {
  AudioEngine,
  DEFAULT_BPM,
  MASTER_LIMITER_CONFIG,
  METRONOME_PLAYHEAD_ID,
} from './audio/engine.ts';
import { setActivePlayheadBus } from './audio/playhead-bus.ts';
import {
  AudioClipRecorder,
  DEFAULT_EXPORT_LOOPS,
  type RecordedAudioClip,
} from './audio/recorder.ts';
import { setAuditionHandler } from './audio/samples.ts';
import { workspaceToIR } from './compiler/pattern-ir.ts';
import { formatWorkspaceCode } from './compiler/ast-to-code.ts';
import {
  LivePatternCompiler,
  compileWorkspaceToPattern,
} from './compiler/ast-to-pattern.ts';
import { createStudioTelemetry } from './telemetry/studio-telemetry.ts';
import {
  BLOCK_TYPES,
  INITIAL_WORKSPACE_STATE,
  STUDIO_TOOLBOX,
  registerStudioBlocks,
} from './workspace/blocks.ts';
import { evaluateMissions } from './workspace/missions.ts';
import { SONG_PRESETS, getPresetById } from './workspace/presets.ts';
import {
  type StoredSongState,
  WorkspaceAutosaver,
  buildShareUrl,
  captureWorkspaceSongState,
  clampLatencyOffsetMs,
  clampStudioBpm,
  clearCompletedMissionIds,
  decodeSongFromHash,
  encodeSongToHash,
  loadCompletedMissionIds,
  loadLatencyOffsetMs,
  loadSongFromLocalStorage,
  saveCompletedMissionIds,
  saveLatencyOffsetMs,
} from './workspace/storage.ts';
import { pastelZelosTheme } from './workspace/theme.ts';

function getRequiredElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest('input, select, textarea, button, [contenteditable="true"]'));
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function bootstrap(): void {
  const bootstrapStartMs = nowMs();
  const telemetry = createStudioTelemetry();
  telemetry.attachToWindow();
  telemetry.info('studio', 'bootstrap.start');

  registerStudioBlocks();

  const blocklyContainer = getRequiredElement<HTMLDivElement>('blockly-container');
  const playStopButton = getRequiredElement<HTMLButtonElement>('btn-play-stop');
  const tempoSlider = getRequiredElement<HTMLInputElement>('tempo-slider');
  const tempoReadout = getRequiredElement<HTMLSpanElement>('tempo-readout');
  const metronomeButton = getRequiredElement<HTMLButtonElement>('btn-metronome');
  const metronomeDots = Array.from(
    document.querySelectorAll<HTMLSpanElement>('#btn-metronome .metronome-dot'),
  );
  const undoButton = getRequiredElement<HTMLButtonElement>('btn-undo');
  const redoButton = getRequiredElement<HTMLButtonElement>('btn-redo');
  const presetSelect = getRequiredElement<HTMLSelectElement>('preset-select');
  const shareButton = getRequiredElement<HTMLButtonElement>('btn-share');
  const exportWavButton = getRequiredElement<HTMLButtonElement>('btn-export-wav');
  const missionsButton = getRequiredElement<HTMLButtonElement>('btn-missions');
  const missionsBadge = getRequiredElement<HTMLSpanElement>('missions-badge');
  const missionsDrawer = getRequiredElement<HTMLElement>('missions-drawer');
  const missionsList = getRequiredElement<HTMLUListElement>('missions-list');
  const missionsResetButton = getRequiredElement<HTMLButtonElement>('btn-missions-reset');
  const closeMissionsButton = getRequiredElement<HTMLButtonElement>('btn-close-missions');
  const confettiLayer = getRequiredElement<HTMLDivElement>('confetti-layer');
  const codeDrawerButton = getRequiredElement<HTMLButtonElement>('btn-code-drawer');
  const codeDrawer = getRequiredElement<HTMLElement>('code-drawer');
  const codeOutput = getRequiredElement<HTMLElement>('code-drawer-output');
  const copyCodeButton = getRequiredElement<HTMLButtonElement>('btn-copy-code');
  const closeCodeButton = getRequiredElement<HTMLButtonElement>('btn-close-code');
  const syncButton = getRequiredElement<HTMLButtonElement>('btn-sync');
  const syncPopover = getRequiredElement<HTMLDivElement>('sync-popover');
  const syncSlider = getRequiredElement<HTMLInputElement>('sync-slider');
  const syncReadout = getRequiredElement<HTMLSpanElement>('sync-readout');
  const syncResetButton = getRequiredElement<HTMLButtonElement>('btn-sync-reset');
  const syncCloseButton = getRequiredElement<HTMLButtonElement>('btn-sync-close');
  const toastEl = getRequiredElement<HTMLDivElement>('studio-toast');
  const audioStatus = getRequiredElement<HTMLSpanElement>('audio-status');
  const stepDots = Array.from(
    document.querySelectorAll<HTMLSpanElement>('#step-meter .step-dot'),
  );

  for (const preset of SONG_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.name;
    presetSelect.appendChild(option);
  }

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const showToast = (message: string, durationMs = 2600) => {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastEl.textContent = message;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toastEl.hidden = true;
    }, durationMs);
  };

  const updateStepMeter = (activeStep: number | null) => {
    for (let i = 0; i < stepDots.length; i++) {
      const dot = stepDots[i];
      if (dot) {
        dot.classList.toggle('is-active', activeStep === i);
      }
    }
  };

  const updateMetronomeMeter = (activeBeat: number | null) => {
    for (let i = 0; i < metronomeDots.length; i++) {
      const dot = metronomeDots[i];
      if (dot) {
        dot.classList.toggle('is-lit', activeBeat === i);
      }
    }
  };

  const engine = new AudioEngine({
    initialBpm: DEFAULT_BPM,
    onStateChange: (state) => {
      playStopButton.textContent = state.playing ? 'Stop' : 'Play';
      playStopButton.classList.toggle('is-playing', state.playing);
      playStopButton.setAttribute('aria-pressed', String(state.playing));
      metronomeButton.classList.toggle('is-active', state.metronome);
      metronomeButton.setAttribute('aria-pressed', String(state.metronome));
      audioStatus.textContent = `Audio: ${state.audioState} | Limiter -6dB / 0.8`;
      telemetry.updateHealth({
        playing: state.playing,
        audioState: state.audioState,
        bpm: state.bpm,
        limiter: { ...MASTER_LIMITER_CONFIG },
      });
      if (!state.playing) {
        updateStepMeter(null);
      }
      if (!state.playing || !state.metronome) {
        updateMetronomeMeter(null);
      }
    },
  });

  // Connect PlayheadBus before workspace injection/load so all initial blocks register cleanly
  setActivePlayheadBus(engine.playheadBus);

  const applyLatencyOffset = (offsetMs: number, persist: boolean) => {
    const clamped = clampLatencyOffsetMs(offsetMs);
    syncSlider.value = String(clamped);
    syncReadout.textContent = `${clamped > 0 ? '+' : ''}${clamped} ms`;
    syncButton.classList.toggle('has-offset', clamped !== 0);
    engine.playheadBus.setLatencyOffsetMs(clamped);
    if (persist) {
      saveLatencyOffsetMs(clamped);
      telemetry.info('audio', 'sync.offset_changed', { offsetMs: clamped });
    }
  };

  applyLatencyOffset(loadLatencyOffsetMs(), false);

  const workspace = Blockly.inject(blocklyContainer, {
    renderer: 'zelos',
    theme: pastelZelosTheme,
    toolbox: STUDIO_TOOLBOX,
    trashcan: true,
    collapse: true,
    move: {
      scrollbars: true,
      drag: true,
      wheel: true,
    },
    zoom: {
      controls: true,
      wheel: true,
      pinch: true,
      startScale: 1.0,
      maxScale: 1.8,
      minScale: 0.6,
    },
  });

  let currentBpm = DEFAULT_BPM;
  let activePresetId: string | null = null;
  let cleanPresetSnapshotJson: string | null = null;
  let isApplyingProgrammaticState = false;

  const completedMissionIds = loadCompletedMissionIds();
  const clipRecorder = new AudioClipRecorder();
  let exportAutoStartedPlayback = false;
  let isStartingExport = false;

  const CONFETTI_COLORS = [
    '#FF7B7B',
    '#FFB84D',
    '#FFCA3A',
    '#50B87A',
    '#4DC0B5',
    '#7E57C2',
  ] as const;

  const triggerConfettiBurst = () => {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const fragment = document.createDocumentFragment();
    const pieces: HTMLSpanElement[] = [];
    for (let i = 0; i < 24; i++) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${8 + Math.random() * 84}%`;
      piece.style.backgroundColor = CONFETTI_COLORS[i % CONFETTI_COLORS.length]!;
      piece.style.animationDelay = `${Math.round(Math.random() * 180)}ms`;
      piece.style.setProperty('--drift-x', `${Math.round((Math.random() - 0.5) * 140)}px`);
      fragment.appendChild(piece);
      pieces.push(piece);
    }
    confettiLayer.appendChild(fragment);
    setTimeout(() => {
      for (const piece of pieces) {
        piece.remove();
      }
    }, 1500);
  };

  const evaluateAndSyncMissions = (celebrateNew: boolean) => {
    const statuses = evaluateMissions(workspace, completedMissionIds);
    const newlyCompleted: typeof statuses = [];

    if (celebrateNew) {
      for (const status of statuses) {
        if (status.matchedNow && !completedMissionIds.has(status.definition.id)) {
          completedMissionIds.add(status.definition.id);
          newlyCompleted.push(status);
        }
      }
      if (newlyCompleted.length > 0) {
        saveCompletedMissionIds(completedMissionIds);
        for (const item of newlyCompleted) {
          telemetry.incrementMetric('missionCompleteCount');
          telemetry.info('workspace', 'mission.completed', {
            missionId: item.definition.id,
          });
        }
        triggerConfettiBurst();
        engine.playCelebrationChime();
        const headline =
          newlyCompleted.length === 1
            ? `Mission complete: ${newlyCompleted[0]!.definition.title}!`
            : `${newlyCompleted.length} missions completed!`;
        showToast(headline);
      }
    }

    const doneCount = statuses.filter(
      (s) => s.completed || completedMissionIds.has(s.definition.id),
    ).length;
    missionsBadge.textContent = `${doneCount}/${statuses.length}`;

    const listFragment = document.createDocumentFragment();
    for (const status of statuses) {
      const isDone = status.completed || completedMissionIds.has(status.definition.id);
      const li = document.createElement('li');
      li.className = isDone ? 'mission-card is-complete' : 'mission-card';
      li.dataset.missionId = status.definition.id;

      const badge = document.createElement('span');
      badge.className = 'mission-badge';
      badge.textContent = isDone ? '⭐' : status.definition.badge;
      badge.setAttribute('aria-hidden', 'true');

      const copy = document.createElement('div');
      copy.className = 'mission-copy';

      const titleRow = document.createElement('div');
      titleRow.className = 'mission-title-row';

      const titleEl = document.createElement('span');
      titleEl.className = 'mission-title';
      titleEl.textContent = status.definition.title;
      titleRow.appendChild(titleEl);

      if (isDone) {
        const doneTag = document.createElement('span');
        doneTag.className = 'mission-check';
        doneTag.textContent = status.matchedNow ? 'Active' : 'Done';
        titleRow.appendChild(doneTag);
      }

      const goalEl = document.createElement('p');
      goalEl.className = 'mission-goal';
      goalEl.textContent = status.definition.goal;

      const hintEl = document.createElement('p');
      hintEl.className = 'mission-hint';
      hintEl.textContent = status.definition.hint;

      copy.append(titleRow, goalEl, hintEl);
      li.append(badge, copy);
      listFragment.appendChild(li);
    }
    missionsList.replaceChildren(listFragment);
  };

  const getWorkspaceCounts = () => {
    const blocks = workspace.getAllBlocks(false);
    const connectedRootCount = workspace
      .getTopBlocks(false)
      .filter(
        (block) =>
          block.type === BLOCK_TYPES.SONG_ROOT &&
          block.isEnabled() &&
          !block.isInsertionMarker(),
      ).length;
    return {
      blockCount: blocks.length,
      connectedRootCount,
    };
  };

  const setTempoUiAndEngine = (bpm: number) => {
    currentBpm = clampStudioBpm(bpm);
    tempoSlider.value = String(currentBpm);
    tempoReadout.textContent = `${currentBpm} BPM`;
    engine.setBpm(currentBpm);
  };

  let playingScore = workspaceToIR(workspace);
  const refreshCodeDrawer = () => {
    if (codeDrawer.hidden) {
      return;
    }
    codeOutput.textContent = formatWorkspaceCode(playingScore, { bpm: currentBpm });
  };

  const updateUndoRedoButtons = () => {
    undoButton.disabled = workspace.getUndoStack().length === 0;
    redoButton.disabled = workspace.getRedoStack().length === 0;
  };

  const resizeWorkspace = () => Blockly.svgResize(workspace);
  new ResizeObserver(resizeWorkspace).observe(blocklyContainer);

  setAuditionHandler((hapValue) => {
    telemetry.incrementMetric('auditionCount');
    void telemetry
      .traceAsync('audio.audition', () => engine.audition(hapValue), {
        attrs: {
          s: typeof hapValue.s === 'string' ? hapValue.s : null,
          note: typeof hapValue.note === 'string' ? hapValue.note : null,
        },
      })
      .catch((error: unknown) => {
        telemetry.incrementMetric('auditionErrorCount');
        telemetry.error('audio', 'audition.failed', {
          message: error instanceof Error ? error.message : String(error),
        });
      });
  });

  engine.playheadBus.subscribe((tick) => {
    if (tick.blockId === METRONOME_PLAYHEAD_ID) {
      updateMetronomeMeter(tick.step);
      return;
    }
    updateStepMeter(tick.step % 8);
  });

  const compiler = new LivePatternCompiler(
    workspace,
    (pattern) => {
      const counts = getWorkspaceCounts();
      telemetry.setMetric('blockCount', counts.blockCount);
      telemetry.setMetric('connectedRootCount', counts.connectedRootCount);
      telemetry.updateHealth({
        blockCount: counts.blockCount,
        connectedRootCount: counts.connectedRootCount,
      });
      void engine.setPattern(pattern);
      refreshCodeDrawer();
      evaluateAndSyncMissions(!isApplyingProgrammaticState);
    },
    {
      compileFn: (ws) => {
        const compileStart = nowMs();
        const compiled = telemetry.traceSync('pattern.compile', () => {
          const score = workspaceToIR(ws);
          const pattern = compileWorkspaceToPattern(score);
          playingScore = score;
          return pattern;
        });
        const compileMs = Number(Math.max(0, nowMs() - compileStart).toFixed(3));
        telemetry.incrementMetric('compileCount');
        telemetry.setMetric('lastCompileMs', compileMs);
        return compiled;
      },
      onError: (error) => {
        showToast(error instanceof Error ? error.message : 'Check your connected blocks.');
        telemetry.incrementMetric('compileErrorCount');
        telemetry.error('compiler', 'compile.failed', {
          message: error instanceof Error ? error.message : String(error),
        });
      },
    },
  );

  const autosaveWarning = getRequiredElement<HTMLDivElement>('autosave-warning');
  const retrySave = getRequiredElement<HTMLButtonElement>('btn-retry-autosave');
  let activeShare: { hash: string; snapshot: string } | null = null;
  const rememberShare = (hash: string, state: StoredSongState) => {
    activeShare = { hash, snapshot: JSON.stringify(state) };
  };
  const autosaver = new WorkspaceAutosaver(workspace, {
    getBpm: () => currentBpm,
    onSaveFailed: () => {
      if (autosaveWarning.hidden) autosaveWarning.hidden = false;
    },
    onSaved: (state) => {
      // A copied link stays immutable; a divergent, durably saved edit should reload from storage.
      if (activeShare?.hash === window.location.hash && JSON.stringify(state) !== activeShare.snapshot) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        activeShare = null;
      }
      if (!autosaveWarning.hidden) {
        autosaveWarning.hidden = true;
        showToast('Changes saved on this device.');
      }
    },
  });
  retrySave.addEventListener('click', () => {
    if (!autosaver.saveNow()) showToast('Still not saved. Use Library → Save project for a backup.');
  });

  const applySongState = (
    workspaceState: Record<string, unknown>,
    bpm: number,
    options: { presetId?: string | null; saveToStorage?: boolean; shareHash?: string } = {},
  ) => {
    telemetry.traceSync(
      'song.apply_state',
      () => {
        isApplyingProgrammaticState = true;
        try {
          setTempoUiAndEngine(bpm);
          Blockly.Events.disable();
          try {
            Blockly.serialization.workspaces.load(workspaceState, workspace);
          } finally {
            Blockly.Events.enable();
          }
          workspace.clearUndo();
          updateUndoRedoButtons();

          const pattern = compiler.compileNow();
          void engine.setPattern(pattern);
          refreshCodeDrawer();
          evaluateAndSyncMissions(false);

          activePresetId = options.presetId ?? null;
          presetSelect.value = activePresetId ?? '';
          cleanPresetSnapshotJson = activePresetId
            ? JSON.stringify(captureWorkspaceSongState(workspace, currentBpm))
            : null;

          const counts = getWorkspaceCounts();
          telemetry.setMetric('blockCount', counts.blockCount);
          telemetry.setMetric('connectedRootCount', counts.connectedRootCount);
          telemetry.updateHealth({
            bpm: currentBpm,
            activePresetId,
            blockCount: counts.blockCount,
            connectedRootCount: counts.connectedRootCount,
          });

          if (options.shareHash) {
            // Blockly normalizes imported blocks on load; compare against the editor's canonical form.
            rememberShare(options.shareHash, captureWorkspaceSongState(workspace, currentBpm));
          }
          if (options.saveToStorage !== false) {
            autosaver.saveNow();
          }
        } finally {
          isApplyingProgrammaticState = false;
        }
      },
      { attrs: { presetId: options.presetId ?? null, bpm } },
    );
  };

  workspace.addChangeListener((event) => {
    updateUndoRedoButtons();
    if (isApplyingProgrammaticState || event.isUiEvent) {
      return;
    }
    if (cleanPresetSnapshotJson !== null) {
      const nowJson = JSON.stringify(captureWorkspaceSongState(workspace, currentBpm));
      if (nowJson !== cleanPresetSnapshotJson) {
        presetSelect.value = '';
      }
    }
  });

  // Load priority: 1) valid #s= URL hash, 2) localStorage autosave, 3) Starter Preset #1
  const rawInitialHash = window.location.hash;
  const hashSong = decodeSongFromHash(rawInitialHash);
  if (hashSong) {
    applySongState(hashSong.workspace, hashSong.bpm, { shareHash: rawInitialHash });
    showToast('Loaded shared song!');
  } else {
    if (rawInitialHash.startsWith('#s=')) {
      showToast("Share link couldn't be read — restored your studio.");
    }
    const savedSong = loadSongFromLocalStorage();
    if (savedSong) {
      applySongState(savedSong.workspace, savedSong.bpm, { saveToStorage: false });
    } else {
      const defaultPreset = SONG_PRESETS[0];
      if (defaultPreset) {
        applySongState(defaultPreset.workspace, defaultPreset.bpm, {
          presetId: defaultPreset.id,
          saveToStorage: false,
        });
      } else {
        applySongState(INITIAL_WORKSPACE_STATE, DEFAULT_BPM, { saveToStorage: false });
      }
    }
  }

  const leavePortableProject = setupLibrary({
    capture: () => captureWorkspaceSongState(workspace, currentBpm),
    load: song => applySongState(song.workspace, song.bpm, { saveToStorage: true }),
    refresh: () => {
      refreshInstrumentLabels(workspace);
      void engine.setPattern(compiler.compileNow());
      refreshCodeDrawer();
    },
    notify: showToast,
  });

  resizeWorkspace();

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash;
    activeShare = null;
    if (!hash.startsWith('#s=')) {
      return;
    }
    const decoded = decodeSongFromHash(hash);
    if (!decoded) {
      showToast("Share link couldn't be read.");
      return;
    }
    leavePortableProject();
    applySongState(decoded.workspace, decoded.bpm, { shareHash: hash });
    showToast('Loaded shared song!');
  });

  const downloadRecordedClip = (clip: RecordedAudioClip) => {
    const url = URL.createObjectURL(clip.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = clip.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const resetExportButton = () => {
    exportWavButton.textContent = 'Save WAV';
    exportWavButton.classList.remove('is-recording');
    exportWavButton.setAttribute('aria-pressed', 'false');
  };

  const finishWavExport = (clip: RecordedAudioClip, autoStarted: boolean) => {
    exportAutoStartedPlayback = false;
    resetExportButton();
    downloadRecordedClip(clip);
    telemetry.recordSpan('audio.export_wav', Math.round(clip.durationSeconds * 1000), 'ok', {
      attrs: {
        bpm: currentBpm,
        sampleRate: clip.sampleRate,
        frames: clip.frameCount,
        bytes: clip.blob.size,
      },
    });
    telemetry.incrementMetric('audioExportCount');
    telemetry.info('audio', 'export_wav.completed', {
      filename: clip.filename,
      bytes: clip.blob.size,
      frames: clip.frameCount,
    });
    if (autoStarted && engine.isPlaying()) {
      engine.stop();
    }
    showToast(`Saved ${clip.filename}!`);
  };

  const togglePlayback = () => {
    if (engine.isPlaying()) {
      if (clipRecorder.isRecording()) {
        try {
          const clip = clipRecorder.stop();
          finishWavExport(clip, false);
        } catch {
          resetExportButton();
        }
      }
      telemetry.traceSync('transport.stop', () => {
        engine.stop();
      });
      telemetry.incrementMetric('playbackStopCount');
      telemetry.info('audio', 'transport.stop');
      return;
    }

    // Synchronous AudioContext unlock occurs on the call stack inside start()
    const pattern = compiler.compileNow();
    telemetry.incrementMetric('playbackStartCount');
    telemetry.info('audio', 'transport.play', { bpm: currentBpm });
    void telemetry
      .traceAsync('transport.play', () => engine.start(pattern), {
        attrs: { bpm: currentBpm },
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        audioStatus.textContent = `Audio error: ${message}`;
        telemetry.error('audio', 'transport.play_failed', { message });
      });
  };

  playStopButton.addEventListener('click', togglePlayback);

  window.addEventListener('keydown', (event) => {
    if (
      event.code !== 'Space' ||
      event.repeat ||
      isInteractiveElement(event.target) ||
      Blockly.DropDownDiv.isVisible()
    ) {
      return;
    }
    event.preventDefault();
    togglePlayback();
  });

  tempoSlider.addEventListener('input', () => {
    setTempoUiAndEngine(Number(tempoSlider.value));
    refreshCodeDrawer();
    autosaver.scheduleSave();
  });

  metronomeButton.addEventListener('click', () => {
    void engine.toggleMetronome();
  });

  undoButton.addEventListener('click', () => {
    workspace.undo(false);
  });

  redoButton.addEventListener('click', () => {
    workspace.undo(true);
  });

  presetSelect.addEventListener('change', () => {
    const chosenId = presetSelect.value;
    if (!chosenId) {
      return;
    }
    const preset = getPresetById(chosenId);
    if (!preset) {
      return;
    }

    const currentSnapshotJson = JSON.stringify(
      captureWorkspaceSongState(workspace, currentBpm),
    );
    const hasBlocks = workspace.getAllBlocks(false).length > 0;
    const isModifiedFromCleanPreset =
      cleanPresetSnapshotJson === null || currentSnapshotJson !== cleanPresetSnapshotJson;

    if (hasBlocks && isModifiedFromCleanPreset) {
      const confirmed = window.confirm(
        `Load "${preset.name}"? Your current song edits will be replaced.`,
      );
      if (!confirmed) {
        presetSelect.value =
          cleanPresetSnapshotJson !== null && currentSnapshotJson === cleanPresetSnapshotJson
            ? (activePresetId ?? '')
            : '';
        return;
      }
    }

    leavePortableProject();
    applySongState(preset.workspace, preset.bpm, {
      presetId: preset.id,
      saveToStorage: true,
    });
    telemetry.incrementMetric('presetLoadCount');
    telemetry.info('workspace', 'preset.loaded', {
      presetId: preset.id,
      bpm: preset.bpm,
    });
    showToast(`Loaded "${preset.name}"`);
  });

  shareButton.addEventListener('click', () => {
    try {
      const hash = telemetry.traceSync('song.share', () => {
        const songState = captureWorkspaceSongState(workspace, currentBpm);
        const encodedHash = encodeSongToHash(songState);
        const shareUrl = buildShareUrl(songState, window.location.href);
        window.history.replaceState(window.history.state, '', encodedHash);
        rememberShare(encodedHash, songState);
        void copyTextToClipboard(shareUrl).then((copied) => {
          showToast(copied ? 'Share link copied!' : 'Share link ready in address bar!');
        });
        return encodedHash;
      });
      telemetry.incrementMetric('shareCount');
      telemetry.info('workspace', 'song.shared', { hashLength: hash.length });
    } catch {
      showToast('Song too large for a link. Save a project file instead.');
    }
  });

  const setCodeDrawerOpen = (open: boolean) => {
    if (open && !missionsDrawer.hidden) {
      setMissionsDrawerOpen(false);
    }
    codeDrawer.hidden = !open;
    codeDrawerButton.classList.toggle('is-active', open);
    codeDrawerButton.setAttribute('aria-expanded', String(open));
    if (open) {
      refreshCodeDrawer();
    }
    resizeWorkspace();
  };

  const setMissionsDrawerOpen = (open: boolean) => {
    if (open && !codeDrawer.hidden) {
      codeDrawer.hidden = true;
      codeDrawerButton.classList.remove('is-active');
      codeDrawerButton.setAttribute('aria-expanded', 'false');
    }
    missionsDrawer.hidden = !open;
    missionsButton.classList.toggle('is-active', open);
    missionsButton.setAttribute('aria-expanded', String(open));
    if (open) {
      evaluateAndSyncMissions(false);
    }
    resizeWorkspace();
  };

  codeDrawerButton.addEventListener('click', () => {
    setCodeDrawerOpen(Boolean(codeDrawer.hidden));
  });

  closeCodeButton.addEventListener('click', () => {
    setCodeDrawerOpen(false);
  });

  missionsButton.addEventListener('click', () => {
    setMissionsDrawerOpen(Boolean(missionsDrawer.hidden));
  });

  closeMissionsButton.addEventListener('click', () => {
    setMissionsDrawerOpen(false);
  });

  missionsResetButton.addEventListener('click', () => {
    completedMissionIds.clear();
    clearCompletedMissionIds();
    evaluateAndSyncMissions(false);
    showToast('Mission progress reset.');
  });

  exportWavButton.addEventListener('click', () => {
    if (clipRecorder.isRecording()) {
      const clip = clipRecorder.stop();
      finishWavExport(clip, exportAutoStartedPlayback);
      return;
    }
    if (isStartingExport) {
      return;
    }
    isStartingExport = true;
    const autoStarted = !engine.isPlaying();
    exportAutoStartedPlayback = autoStarted;

    void (async () => {
      try {
        if (autoStarted) {
          await engine.start(compiler.compileNow());
        } else {
          await engine.ensureInitialized();
        }
        const ctx = engine.getAudioContext();
        const safetyBus = engine.getSafetyBus();
        if (!ctx || !safetyBus) {
          throw new Error('Audio engine failed to initialize');
        }
        await clipRecorder.start({
          ctx,
          safetyBus,
          bpm: currentBpm,
          loops: DEFAULT_EXPORT_LOOPS,
          onAutoComplete: (clip) => finishWavExport(clip, autoStarted),
        });
        exportWavButton.textContent = 'Recording...';
        exportWavButton.classList.add('is-recording');
        exportWavButton.setAttribute('aria-pressed', 'true');
      } catch (error: unknown) {
        clipRecorder.cancel();
        resetExportButton();
        if (autoStarted && engine.isPlaying()) {
          engine.stop();
        }
        exportAutoStartedPlayback = false;
        const message = error instanceof Error ? error.message : String(error);
        telemetry.incrementMetric('audioExportErrorCount');
        telemetry.recordSpan('audio.export_wav', 0, 'error', { attrs: { error: message } });
        telemetry.error('audio', 'export_wav.failed', { message });
        showToast('Could not record audio clip.');
      } finally {
        isStartingExport = false;
      }
    })();
  });

  copyCodeButton.addEventListener('click', () => {
    const code = codeOutput.textContent ?? '';
    void copyTextToClipboard(code).then((copied) => {
      showToast(copied ? 'Strudel code copied!' : 'Select code to copy.');
    });
  });

  const setSyncPopoverOpen = (open: boolean) => {
    syncPopover.hidden = !open;
    syncButton.classList.toggle('is-active', open);
    syncButton.setAttribute('aria-expanded', String(open));
  };

  syncButton.addEventListener('click', () => {
    setSyncPopoverOpen(Boolean(syncPopover.hidden));
  });

  syncCloseButton.addEventListener('click', () => {
    setSyncPopoverOpen(false);
  });

  syncSlider.addEventListener('input', () => {
    applyLatencyOffset(Number(syncSlider.value), true);
  });

  syncResetButton.addEventListener('click', () => {
    applyLatencyOffset(0, true);
  });

  registerSW({
    immediate: true,
    onOfflineReady() {
      telemetry.info('pwa', 'offline.ready');
      showToast('Ready to play offline!');
    },
  });

  const bootstrapMs = Number(Math.max(0, nowMs() - bootstrapStartMs).toFixed(3));
  const finalCounts = getWorkspaceCounts();
  telemetry.setMetric('bootstrapMs', bootstrapMs);
  telemetry.recordSpan('studio.bootstrap', bootstrapMs, 'ok', {
    attrs: {
      presetId: activePresetId,
      bpm: currentBpm,
      blockCount: finalCounts.blockCount,
    },
  });
  telemetry.updateHealth({
    status: 'ready',
    ready: true,
    bpm: currentBpm,
    limiter: { ...MASTER_LIMITER_CONFIG },
    blockCount: finalCounts.blockCount,
    connectedRootCount: finalCounts.connectedRootCount,
    activePresetId,
  });
  telemetry.info('studio', 'bootstrap.ready', {
    bootstrapMs,
    bpm: currentBpm,
    blockCount: finalCounts.blockCount,
    connectedRootCount: finalCounts.connectedRootCount,
    activePresetId,
  });
}

bootstrap();
