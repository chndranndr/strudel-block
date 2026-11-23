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
import { setAuditionHandler } from './audio/samples.ts';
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
import { SONG_PRESETS, getPresetById } from './workspace/presets.ts';
import {
  WorkspaceAutosaver,
  buildShareUrl,
  captureWorkspaceSongState,
  clampLatencyOffsetMs,
  clampStudioBpm,
  decodeSongFromHash,
  encodeSongToHash,
  loadLatencyOffsetMs,
  loadSongFromLocalStorage,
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
      // Fall back to execCommand below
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

  const refreshCodeDrawer = () => {
    if (codeDrawer.hidden) {
      return;
    }
    codeOutput.textContent = formatWorkspaceCode(workspace, { bpm: currentBpm });
  };

  const updateUndoRedoButtons = () => {
    undoButton.disabled = workspace.getUndoStack().length === 0;
    redoButton.disabled = workspace.getRedoStack().length === 0;
  };

  const resizeWorkspace = () => Blockly.svgResize(workspace);
  window.addEventListener('resize', resizeWorkspace);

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
    },
    {
      compileFn: (ws) => {
        const compileStart = nowMs();
        const compiled = telemetry.traceSync('pattern.compile', () =>
          compileWorkspaceToPattern(ws),
        );
        const compileMs = Number(Math.max(0, nowMs() - compileStart).toFixed(3));
        telemetry.incrementMetric('compileCount');
        telemetry.setMetric('lastCompileMs', compileMs);
        return compiled;
      },
      onError: (error) => {
        telemetry.incrementMetric('compileErrorCount');
        telemetry.error('compiler', 'compile.failed', {
          message: error instanceof Error ? error.message : String(error),
        });
      },
    },
  );

  const autosaver = new WorkspaceAutosaver(workspace, {
    getBpm: () => currentBpm,
  });

  const applySongState = (
    workspaceState: Record<string, unknown>,
    bpm: number,
    options: { presetId?: string | null; saveToStorage?: boolean } = {},
  ) => {
    telemetry.traceSync(
      'song.apply_state',
      () => {
        isApplyingProgrammaticState = true;
        try {
          setTempoUiAndEngine(bpm);
          Blockly.serialization.workspaces.load(workspaceState, workspace);
          workspace.clearUndo();
          updateUndoRedoButtons();

          const pattern = compiler.compileNow();
          void engine.setPattern(pattern);
          refreshCodeDrawer();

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
    applySongState(hashSong.workspace, hashSong.bpm, { saveToStorage: true });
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

  resizeWorkspace();

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash;
    if (!hash.startsWith('#s=')) {
      return;
    }
    const decoded = decodeSongFromHash(hash);
    if (!decoded) {
      showToast("Share link couldn't be read.");
      return;
    }
    applySongState(decoded.workspace, decoded.bpm, { saveToStorage: true });
    showToast('Loaded shared song!');
  });

  const togglePlayback = () => {
    if (engine.isPlaying()) {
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
    const hash = telemetry.traceSync('song.share', () => {
      const songState = captureWorkspaceSongState(workspace, currentBpm);
      const encodedHash = encodeSongToHash(songState);
      const shareUrl = buildShareUrl(songState, window.location.href);
      window.history.replaceState(null, '', encodedHash);
      void copyTextToClipboard(shareUrl).then((copied) => {
        showToast(copied ? 'Share link copied!' : 'Share link ready in address bar!');
      });
      return encodedHash;
    });
    telemetry.incrementMetric('shareCount');
    telemetry.info('workspace', 'song.shared', { hashLength: hash.length });
  });

  const setCodeDrawerOpen = (open: boolean) => {
    codeDrawer.hidden = !open;
    codeDrawerButton.classList.toggle('is-active', open);
    codeDrawerButton.setAttribute('aria-expanded', String(open));
    if (open) {
      refreshCodeDrawer();
    }
    resizeWorkspace();
  };

  codeDrawerButton.addEventListener('click', () => {
    setCodeDrawerOpen(Boolean(codeDrawer.hidden));
  });

  closeCodeButton.addEventListener('click', () => {
    setCodeDrawerOpen(false);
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
