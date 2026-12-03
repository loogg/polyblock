import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildHandleScriptsMeta } from '../backends/eventMode';
import { buildHandleSharedModule } from '../backends/sharedModule';
import { backendRegistry } from '../backends/registry';
import {
  reconcileSharedCallBlocks,
  registerPolyBlocks,
  renameSharedCallBlocksInWorkspace,
} from '../blocks/definitions';
import {
  LocalVarFieldDropdown,
  NEW_LOCAL_VAR_SENTINEL,
  RENAME_LOCAL_VAR_SENTINEL,
  renameLocalVarInEnclosingScope,
  repaintScopedVariableFieldsInSubtree,
  ScopedFieldVariable,
} from '../blocks/scopedFields';
import { renameSharedFunctionCallsInHandle } from '../projects/handleVariables';
import {
  bindWorkspaceContext,
  getActiveChannelPoolConfig,
  getActiveHandleSharedVariables,
  getSiblingScriptDropdownOptions,
  patchWorkspaceContext,
  setActiveChannelPoolConfig,
  setActiveHandleScripts,
  setActiveHandleSharedFunctions,
  setActiveHandleSharedVariables,
  setActiveProjectCapabilities,
  withWorkspaceCompileContext,
} from '../blocks/workspaceContextBridge';
import { extensionRegistry } from '../extensions/registry';

const RT_TIMERS_CAP = 'rt.timers';
import {
  getHandleChannelPoolConfig,
  instantiateProjectFromTemplate,
} from '../projects/store';
import { WorkerRuntimeScheduler } from '../../workers/runtimeScheduler';

function loadWs(json: Record<string, unknown>): Blockly.Workspace {
  const ws = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(json, ws);
  return ws;
}

describe('Phase 5 & 6: Event-Driven ABI, Local Scoped Vars, Scope Tree & Multi-Channel Timers', () => {
  beforeAll(() => {
    registerPolyBlocks();
    extensionRegistry.ensureInitialized();
  });

  it('generates centralized entry-script on_timer(id) router, Style A1 shared module, clean companion branch functions, and precise Python global declarations', () => {
    const proj = instantiateProjectFromTemplate('event_timer_demo');
    const hdl = proj.handles[0];
    setActiveChannelPoolConfig(
      RT_TIMERS_CAP,
      getHandleChannelPoolConfig(hdl, RT_TIMERS_CAP),
    );
    setActiveHandleSharedVariables(hdl.sharedVariables ?? []);
    const scriptMetas = buildHandleScriptsMeta(hdl);

    // 1. Entry script `main` (on_start with require("timers") + central on_timer(id) router, on_run, on_button, on_stop)
    const mainScript = hdl.scripts[0];
    const timersScript = hdl.scripts[1];
    expect(mainScript.name).toBe('main');
    expect(timersScript.name).toBe('timers');

    setActiveHandleScripts(scriptMetas, mainScript.id);
    const mainWs = loadWs(mainScript.workspace);
    const luaMain = backendRegistry.get('lua').generate(mainWs);
    expect(luaMain.isEventDriven).toBe(true);
    expect(luaMain.diagnostics).toHaveLength(0);
    expect(luaMain.code).toContain('local shared = require("shared")');
    expect(luaMain.code).toContain('shared.led_on = false');
    expect(luaMain.code).toContain('shared.ticks = 0');
    expect(luaMain.code).toContain('local rt = require("rt")');
    expect(luaMain.code).toContain('local board = require("board")');
    expect(luaMain.code).toContain('function on_start()');
    expect(luaMain.code).toContain('require("timers")');
    expect(luaMain.code).toContain('rt.set_run_period(100)');
    expect(luaMain.code).toContain('function on_run()');
    expect(luaMain.code).toContain('local cur_temp = board.read_temp()');
    expect(luaMain.code).toContain('function on_button(key, pressed)');
    expect(luaMain.code).toContain('if key == "A" and pressed then');
    expect(luaMain.code).toContain('function on_stop()');
    expect(luaMain.code).toContain('rt.start_timer(0, 500, 0) -- T0: 心跳灯');
    expect(luaMain.code).toContain('rt.start_timer(1, 400, 3) -- T1: 告警倒计时');
    // Central router lives in main.lua and guards conditional require safely!
    expect(luaMain.code).toContain('function on_timer(id)');
    expect(luaMain.code).toContain('if on_timer_0 then on_timer_0() end');
    expect(luaMain.code).toContain('if on_timer_1 then on_timer_1() end');
    expect(luaMain.code).not.toContain('rt.on_timer(');
    expect(luaMain.debugCode).toContain('__poly_init_scheduler');
    expect(luaMain.debugCode).toContain('__poly_sync_handlers');
    expect(luaMain.debugCode).toContain('coroutine.create(on_start)');
    expect(luaMain.debugCode).toContain('__poly_next_event():await()');
    expect(luaMain.sourceMap['ev_start_t0']).toBeDefined();

    // Verify Scope-Tree variable classification on main.lua
    const scopes = luaMain.variableScopes ?? [];
    const runNode = scopes.find((s) => s.label.includes('on_run'));
    expect(runNode).toBeDefined();
    expect(
      runNode!.variables.some((v) => v.name === 'cur_temp' && v.kind === 'local'),
    ).toBe(true);

    const pyMain = backendRegistry.get('python').generate(mainWs);
    expect(pyMain.isEventDriven).toBe(true);
    expect(pyMain.diagnostics).toHaveLength(0);
    expect(pyMain.code).toContain('import rt');
    expect(pyMain.code).toContain('import board');
    expect(pyMain.code).toContain('import sys');
    // Style A1 cross-file shared state module (`shared.py`): zero duplicate `= None` or `global`!
    expect(pyMain.code).toContain('import shared');
    expect(pyMain.code).not.toContain('led_on = None');
    expect(pyMain.code).not.toContain('ticks = None');
    expect(pyMain.code).not.toContain('global led_on');
    expect(pyMain.code).not.toContain('global ticks');
    expect(pyMain.code).toContain('shared.led_on = False');
    expect(pyMain.code).toContain('shared.ticks = 0');
    // Must use legal `import timers` inside async def on_start() — NEVER `from timers import *`!
    expect(pyMain.code).toContain('import timers');
    expect(pyMain.code).not.toContain('from timers import *');
    expect(pyMain.code).toContain('async def on_start():');
    expect(pyMain.code).not.toContain('global cur_temp');
    // Callbacks that don't mutate non-shared globals emit ZERO `global` line!
    expect(pyMain.code).toMatch(/def on_run\(\):\n  cur_temp = board\.read_temp\(\)/);
    expect(pyMain.code).toMatch(/def on_button\(key, pressed\):\n  if key == "A" and pressed:/);
    expect(pyMain.code).toMatch(/def on_stop\(\):\n  board\.led\(False\)/);
    // Central router in main.py dispatches via sys.modules.get("timers") safely!
    expect(pyMain.code).toContain('def on_timer(id):');
    expect(pyMain.code).toContain('_m = sys.modules.get("timers")');
    expect(pyMain.code).toContain('_m.on_timer_0()');
    expect(pyMain.code).toContain('_m.on_timer_1()');
    expect(pyMain.debugCode).toContain('await _poly.next_event()');
    mainWs.dispose();

    // 2. Companion script `timers` emits ONLY branch functions `on_timer_0` / `on_timer_1` (ZERO duplicate `on_timer(id)`!)
    setActiveHandleScripts(scriptMetas, timersScript.id);
    const timersWs = loadWs(timersScript.workspace);
    const luaTimers = backendRegistry.get('lua').generate(timersWs);
    expect(luaTimers.diagnostics).toHaveLength(0);
    expect(luaTimers.code).toContain('local shared = require("shared")');
    expect(luaTimers.code).toContain('shared.ticks = shared.ticks + 1');
    expect(luaTimers.code).toContain('function on_timer_0()');
    expect(luaTimers.code).toContain('function on_timer_1()');
    expect(luaTimers.code).not.toContain('local function on_timer_0');
    expect(luaTimers.code).not.toContain('function on_timer(id)');
    expect(luaTimers.sourceMap['ev_print_t1']).toBeDefined();

    const pyTimers = backendRegistry.get('python').generate(timersWs);
    expect(pyTimers.diagnostics).toHaveLength(0);
    expect(pyTimers.code).toContain('import shared');
    expect(pyTimers.code).not.toContain('led_on = None');
    expect(pyTimers.code).not.toContain('ticks = None');
    expect(pyTimers.code).not.toContain('global led_on');
    expect(pyTimers.code).not.toContain('global ticks');
    expect(pyTimers.code).toContain('shared.led_on = not shared.led_on');
    expect(pyTimers.code).toContain('shared.ticks += 1');
    expect(pyTimers.code).toContain('def on_timer_0():');
    expect(pyTimers.code).toContain('def on_timer_1():');
    expect(pyTimers.code).not.toContain('def on_timer(id):');

    // 3. Single-file handle (`oneshot_vm`) stays clean: ZERO `import shared`, keeps standard module globals!
    const oneshotHdl = proj.handles.find((h) => h.name === 'oneshot_vm')!;
    setActiveHandleSharedVariables(oneshotHdl.sharedVariables ?? []);
    const oneshotMetas = buildHandleScriptsMeta(oneshotHdl);
    setActiveHandleScripts(oneshotMetas, oneshotHdl.scripts[0].id);
    const oneshotWs = loadWs(oneshotHdl.scripts[0].workspace);
    const pyOneshot = backendRegistry.get('python').generate(oneshotWs);
    expect(pyOneshot.code).not.toContain('import shared');
    expect(pyOneshot.code).toContain('count = None');
    expect(pyOneshot.code).toContain('global count');
    oneshotWs.dispose();

    timersWs.dispose();
    setActiveHandleScripts([], null);
    setActiveHandleSharedVariables(null);
    setActiveChannelPoolConfig(RT_TIMERS_CAP, { count: 8, aliases: {} });
  });

  it('flags duplicate timer hats and out-of-range timer channel IDs in static diagnostics', () => {
    setActiveChannelPoolConfig(RT_TIMERS_CAP, { count: 4, aliases: {} });
    const ws = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          { type: 'poly_on_timer', id: 'hat_t0_a', x: 10, y: 10, fields: { TIMER_ID: '0' } },
          { type: 'poly_on_timer', id: 'hat_t0_b', x: 200, y: 10, fields: { TIMER_ID: '0' } },
          { type: 'poly_on_timer', id: 'hat_t9_oob', x: 400, y: 10, fields: { TIMER_ID: '9' } },
        ],
      },
    });

    const res = backendRegistry.get('lua').generate(ws);
    expect(res.diagnostics.some((d) => d.id.startsWith('dup-hat-poly_on_timer-0'))).toBe(true);
    expect(
      res.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('pool-rt.timers-oob-9'),
      ),
    ).toBe(true);

    // When 'rt.timers' section is disabled (even if other rt sections are on), flag cap-missing-rt.timers diagnostic
    setActiveProjectCapabilities(['rt.lifecycle', 'rt.tick']);
    const resNoCap = backendRegistry.get('lua').generate(ws);
    expect(
      resNoCap.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('cap-missing-rt.timers-'),
      ),
    ).toBe(true);

    ws.dispose();
    setActiveProjectCapabilities(null);
    setActiveChannelPoolConfig(RT_TIMERS_CAP, { count: 8, aliases: {} });
  });

  it('schedules repeat timers, elapsed values, button edges, and isolates multiple schedulers', async () => {
    const msgsA: Array<Record<string, unknown>> = [];
    const msgsB: Array<Record<string, unknown>> = [];
    const schedA = new WorkerRuntimeScheduler({
      runId: 'ctx-a',
      timerCount: 4,
      post: (m) => msgsA.push(m),
    });
    const schedB = new WorkerRuntimeScheduler({
      runId: 'ctx-b',
      timerCount: 4,
      post: (m) => msgsB.push(m),
    });

    expect(() => schedA.startTimer(5, 50, 1)).toThrow(/超出当前项目配置范围/);

    schedA.startTimer(0, 25, 2);
    expect(schedA.isTimerRunning(0)).toBe(true);
    expect(schedB.isTimerRunning(0)).toBe(false);
    expect(schedB.getTimerValue(0)).toBe(0);

    expect(schedA.initCoroutineMode(false, false, true, false)).toBe(true);
    const ev1 = await schedA.nextEvent();
    expect(ev1).toBe('timer:0');
    expect(schedA.isTimerRunning(0)).toBe(true);

    const ev2 = await schedA.nextEvent();
    expect(ev2).toBe('timer:0');
    expect(schedA.isTimerRunning(0)).toBe(false);
    expect(schedA.getTimerValue(0)).toBe(0);

    const ev3 = await schedA.nextEvent();
    expect(ev3).toBe('done');

    expect(schedB.initCoroutineMode(false, false, false, true)).toBe(true);
    schedB.enqueueEvent('on_button', ['A', true]);
    expect(await schedB.nextEvent()).toBe('event:["on_button",["A",true]]');
    schedB.requestGracefulStop();
    expect(await schedB.nextEvent()).toBe('stop');
  });

  it('flags poly_wait_ms inside event callbacks as Option A error, while allowing it in on_start', () => {
    const ws = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'ok_start',
            x: 20,
            y: 20,
            inputs: {
              BODY: {
                block: {
                  type: 'poly_wait_ms',
                  id: 'wait_in_start',
                  inputs: {
                    MS: { shadow: { type: 'math_number', id: 'm1', fields: { NUM: 100 } } },
                  },
                },
              },
            },
          },
          {
            type: 'poly_on_run',
            id: 'bad_run',
            x: 320,
            y: 20,
            inputs: {
              BODY: {
                block: {
                  type: 'poly_wait_ms',
                  id: 'wait_in_run',
                  inputs: {
                    MS: { shadow: { type: 'math_number', id: 'm2', fields: { NUM: 50 } } },
                  },
                },
              },
            },
          },
          {
            type: 'poly_on_timer',
            id: 'bad_timer',
            x: 620,
            y: 20,
            fields: { TIMER_ID: '0' },
            inputs: {
              BODY: {
                block: {
                  type: 'poly_wait_ms',
                  id: 'wait_in_timer',
                  inputs: {
                    MS: { shadow: { type: 'math_number', id: 'm3', fields: { NUM: 50 } } },
                  },
                },
              },
            },
          },
        ],
      },
    });

    const luaRes = backendRegistry.get('lua').generate(ws);
    expect(luaRes.code).toContain('sleep_ms(100)');
    expect(
      luaRes.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id === 'wait-in-callback-on_run-wait_in_run' &&
          d.blockId === 'wait_in_run',
      ),
    ).toBe(true);
    expect(
      luaRes.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id === 'wait-in-callback-on_timer-wait_in_timer' &&
          d.blockId === 'wait_in_timer',
      ),
    ).toBe(true);
    expect(luaRes.diagnostics.some((d) => d.blockId === 'wait_in_start')).toBe(false);
    ws.dispose();
  });

  it('freezes logical clock during pauseClock and dispatches overdue timers & on_run fairly without starvation', async () => {
    const sched = new WorkerRuntimeScheduler({
      runId: 'fair-test',
      timerCount: 4,
      timeSliceMs: 20,
      post: () => {},
    });

    const t0 = sched.now();
    sched.pauseClock();
    await new Promise((r) => setTimeout(r, 45));
    sched.resumeClock(0);
    const t1 = sched.now();
    // Entire 45ms pause must be frozen out of logical clock
    expect(t1 - t0).toBeLessThan(12);

    // Start T0 (20ms), T1 (20ms), and on_run (20ms) then wait 40ms so ALL THREE are overdue simultaneously
    sched.setRunPeriod(20);
    sched.startTimer(0, 20, 0);
    sched.startTimer(1, 20, 0);
    expect(sched.initCoroutineMode(false, true, true, false)).toBe(true);

    await new Promise((r) => setTimeout(r, 40));

    // Over 6 consecutive dispatches, ALL THREE sources (timer:0, timer:1, run) must get fair turns
    const dispatched: string[] = [];
    for (let i = 0; i < 6; i++) {
      dispatched.push(await sched.nextEvent());
    }
    expect(dispatched).toContain('timer:0');
    expect(dispatched).toContain('timer:1');
    expect(dispatched).toContain('run');
  });

  it('allows multi-file split timers on distinct channels with central main router + auto-require, flags same-channel cross-file collisions, and prevents Python param/global SyntaxError', async () => {
    // 1. Cross-file collision when BOTH `main` and `timers` bind the SAME channel T0 + duplicate `on_start`
    setActiveHandleScripts(
      [
        {
          id: 's_main',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start', 'on_timer'],
          requiredScripts: ['timers'],
          dispatchBranches: [
            {
              blockType: 'poly_on_timer',
              eventName: 'on_timer',
              fnPrefix: 'on_timer_',
              fnName: 'on_timer_0',
              dupKey: '0',
              params: ['id'],
              condition: { lua: 'id == 0', python: 'id == 0' },
              comment: { lua: '', python: '' },
              scriptId: 's_main',
              scriptName: 'main',
            },
          ],
        },
        {
          id: 's_timers',
          name: 'timers',
          isEntry: false,
          declaredEvents: ['on_start', 'on_timer'],
          requiredScripts: [],
          dispatchBranches: [
            {
              blockType: 'poly_on_timer',
              eventName: 'on_timer',
              fnPrefix: 'on_timer_',
              fnName: 'on_timer_0',
              dupKey: '0',
              params: ['id'],
              condition: { lua: 'id == 0', python: 'id == 0' },
              comment: { lua: '', python: '' },
              scriptId: 's_timers',
              scriptName: 'timers',
            },
          ],
        },
      ],
      's_main',
    );
    const conflictWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'cf_s',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_require_script',
                  id: 'cf_req',
                  fields: { SCRIPT: 'timers' },
                },
              },
            },
          },
          {
            type: 'poly_on_timer',
            id: 'cf_t0',
            fields: { TIMER_ID: '0' },
          },
        ],
      },
    });
    const res = backendRegistry.get('lua').generate(conflictWs);
    expect(
      res.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id.startsWith('handle-dup-lifecycle-on_start-timers'),
      ),
    ).toBe(true);
    expect(
      res.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id.startsWith('cross-file-branch-dup-on_timer-0-timers'),
      ),
    ).toBe(true);
    conflictWs.dispose();

    // 2. Multi-file split on DISTINCT channels (T0 in timers_a, T1 in timers_b, T2 in main):
    //    No magic auto-import! Missing `poly_require_script` is flagged as static `error`;
    //    once explicitly required in `on_start`, 0 diagnostics + ONE sorted `on_timer(id)` in `main`!
    const splitCompanionMetas = [
      {
        id: 's_split_a',
        name: 'timers_a',
        isEntry: false,
        declaredEvents: ['on_timer'],
        requiredScripts: [],
        dispatchBranches: [
          {
            blockType: 'poly_on_timer',
            eventName: 'on_timer',
            fnPrefix: 'on_timer_',
            fnName: 'on_timer_0',
            dupKey: '0',
            params: ['id'],
            condition: { lua: 'id == 0', python: 'id == 0' },
            comment: { lua: '', python: '' },
            scriptId: 's_split_a',
            scriptName: 'timers_a',
          },
        ],
      },
      {
        id: 's_split_b',
        name: 'timers_b',
        isEntry: false,
        declaredEvents: ['on_timer'],
        requiredScripts: [],
        dispatchBranches: [
          {
            blockType: 'poly_on_timer',
            eventName: 'on_timer',
            fnPrefix: 'on_timer_',
            fnName: 'on_timer_1',
            dupKey: '1',
            params: ['id'],
            condition: { lua: 'id == 1', python: 'id == 1' },
            comment: { lua: '', python: '' },
            scriptId: 's_split_b',
            scriptName: 'timers_b',
          },
        ],
      },
    ];
    // 2a. Unloaded companions -> static error `companion-not-loaded-*` (NO auto-import!)
    setActiveHandleScripts(
      [
        {
          id: 's_split_main',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start', 'on_timer'],
          requiredScripts: [],
          dispatchBranches: [],
        },
        ...splitCompanionMetas,
      ],
      's_split_main',
    );
    const unloadedMainWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'sp_unloaded',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_print',
                  id: 'sp_pr0',
                  inputs: { VALUE: { block: { type: 'text', id: 'sp_txt0', fields: { TEXT: 'boot' } } } },
                },
              },
            },
          },
          { type: 'poly_on_timer', id: 'sp_t2_0', fields: { TIMER_ID: '2' } },
        ],
      },
    });
    const unloadedRes = backendRegistry.get('lua').generate(unloadedMainWs);
    expect(
      unloadedRes.diagnostics.some(
        (d) => d.severity === 'error' && d.id === 'companion-not-loaded-timers_a',
      ),
    ).toBe(true);
    expect(
      unloadedRes.diagnostics.some(
        (d) => d.severity === 'error' && d.id === 'companion-not-loaded-timers_b',
      ),
    ).toBe(true);
    expect(unloadedRes.code).not.toContain('require("timers_a")');
    unloadedMainWs.dispose();

    // 2b. Explicitly required in `on_start` -> 0 diagnostics + sorted central router!
    setActiveHandleScripts(
      [
        {
          id: 's_split_main',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start', 'on_timer'],
          requiredScripts: ['timers_a', 'timers_b'],
          dispatchBranches: [],
        },
        ...splitCompanionMetas,
      ],
      's_split_main',
    );
    const splitMainWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'sp_start',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_require_script',
                  id: 'sp_req_a',
                  fields: { SCRIPT: 'timers_a' },
                  next: {
                    block: {
                      type: 'poly_require_script',
                      id: 'sp_req_b',
                      fields: { SCRIPT: 'timers_b' },
                    },
                  },
                },
              },
            },
          },
          {
            type: 'poly_on_timer',
            id: 'sp_t2',
            fields: { TIMER_ID: '2' },
          },
        ],
      },
    });
    const splitLua = backendRegistry.get('lua').generate(splitMainWs);
    expect(splitLua.diagnostics).toHaveLength(0);
    expect(splitLua.code).toContain('require("timers_a")');
    expect(splitLua.code).toContain('require("timers_b")');
    expect(splitLua.code).toContain('function on_timer(id)');
    expect(splitLua.code).toContain('if on_timer_0 then on_timer_0() end');
    expect(splitLua.code).toContain('if on_timer_1 then on_timer_1() end');
    expect(splitLua.code).toContain('on_timer_2()');

    const splitPy = backendRegistry.get('python').generate(splitMainWs);
    expect(splitPy.diagnostics).toHaveLength(0);
    expect(splitPy.code).toContain('import timers_a');
    expect(splitPy.code).toContain('import timers_b');
    expect(splitPy.code).toContain('import sys');
    expect(splitPy.code).toContain('_m = sys.modules.get("timers_a")');
    expect(splitPy.code).toContain('_m = sys.modules.get("timers_b")');
    expect(splitPy.code).toContain('on_timer_2()');
    splitMainWs.dispose();

    // 3. Python param/global SyntaxError regression check: global var named `key` inside `on_button(key, pressed)`
    setActiveHandleScripts([], null);
    const paramShadowWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_button',
            id: 'pb_shadow',
            fields: { KEY: 'A', EDGE: 'press' },
            inputs: {
              BODY: {
                block: {
                  type: 'variables_set',
                  id: 'vs_key',
                  fields: { VAR: { id: 'v_key' } },
                  inputs: { VALUE: { block: { type: 'text', id: 't_k', fields: { TEXT: 'X' } } } },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: 'key', id: 'v_key' }],
    });
    const shadowPy = backendRegistry.get('python').generate(paramShadowWs);
    expect(shadowPy.code).not.toContain('global key');
    paramShadowWs.dispose();

    // 4. Pure hat-driven event-loop detection across the whole handle:
    setActiveHandleScripts(
      [
        {
          id: 's_main_only',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start'],
          requiredScripts: ['timers'],
          dispatchBranches: [],
        },
        {
          id: 's_timers_hat',
          name: 'timers',
          isEntry: false,
          declaredEvents: ['on_timer'],
          requiredScripts: [],
          dispatchBranches: [
            {
              blockType: 'poly_on_timer',
              eventName: 'on_timer',
              fnPrefix: 'on_timer_',
              fnName: 'on_timer_0',
              dupKey: '0',
              params: ['id'],
              condition: { lua: 'id == 0', python: 'id == 0' },
              comment: { lua: '', python: '' },
              scriptId: 's_timers_hat',
              scriptName: 'timers',
            },
          ],
        },
      ],
      's_main_only',
    );
    const mainOnlyWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'mo_s',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_require_script',
                  id: 'mo_req',
                  fields: { SCRIPT: 'timers' },
                  next: {
                    block: {
                      type: 'poly_start_timer',
                      id: 'mo_t0',
                      fields: { TIMER_ID: '0' },
                      inputs: {
                        PERIOD_MS: { shadow: { type: 'math_number', id: 'mo_ms', fields: { NUM: 200 } } },
                        REPEAT: { shadow: { type: 'math_number', id: 'mo_rep', fields: { NUM: 1 } } },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    });
    const mainOnlyRes = backendRegistry.get('lua').generate(mainOnlyWs);
    expect(mainOnlyRes.isEventDriven).toBe(true);
    expect(mainOnlyRes.diagnostics).toHaveLength(0);
    mainOnlyWs.dispose();
    setActiveHandleScripts([], null);

    // setRunPeriod immediately re-arms next trigger (from 5000ms down to 25ms)
    const sched = new WorkerRuntimeScheduler({
      runId: 'period-rearm',
      timerCount: 4,
      post: () => {},
    });
    sched.setRunPeriod(5000);
    sched.initCoroutineMode(false, true, false, false);
    const tStart = performance.now();
    sched.setRunPeriod(25);
    const ev = await sched.nextEvent();
    const elapsed = performance.now() - tStart;
    expect(ev).toBe('run');
    expect(elapsed).toBeLessThan(250);
  });

  it('generates rt.tick / rt.ms_to_tick / rt.is_expired (Scheme A) independently and handles 32-bit uint32 wrap-around', () => {
    const ws = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'tk_s',
            inputs: {
              BODY: {
                block: {
                  type: 'variables_set',
                  id: 'tk_set0',
                  fields: { VAR: { id: 'v_t0' } },
                  inputs: { VALUE: { block: { type: 'poly_rt_tick', id: 'tk_get' } } },
                  next: {
                    block: {
                      type: 'poly_print',
                      id: 'tk_pr',
                      inputs: {
                        VALUE: {
                          block: {
                            type: 'poly_rt_is_expired',
                            id: 'tk_exp',
                            inputs: {
                              START: { block: { type: 'variables_get', id: 'tk_v', fields: { VAR: { id: 'v_t0' } } } },
                              TIMEOUT: {
                                block: {
                                  type: 'poly_rt_ms_to_tick',
                                  id: 'tk_conv',
                                  inputs: { MS: { shadow: { type: 'math_number', id: 'tk_500', fields: { NUM: 500 } } } },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: 't0', id: 'v_t0' }],
    });

    const luaRes = backendRegistry.get('lua').generate(ws);
    expect(luaRes.isEventDriven).toBe(false); // independent pack does NOT force event-loop mode!
    expect(luaRes.code).toContain('local rt = require("rt")');
    expect(luaRes.code).toContain('t0 = rt.tick()');
    expect(luaRes.code).toContain('rt.is_expired(t0, rt.ms_to_tick(500))');

    const pyRes = backendRegistry.get('python').generate(ws);
    expect(pyRes.isEventDriven).toBe(false);
    expect(pyRes.code).toContain('import rt');
    expect(pyRes.code).toContain('t0 = rt.tick()');
    expect(pyRes.code).toContain('rt.is_expired(t0, rt.ms_to_tick(500))');
    ws.dispose();

    // Exact 32-bit unsigned wrap-around verification across 0xFFFFFFFF -> 0x00000000
    const sched = new WorkerRuntimeScheduler({
      runId: 'tick-wrap',
      timerCount: 4,
      tickHz: 1000,
      post: () => {},
    });
    expect(sched.msToTick(0)).toBe(0);
    expect(sched.msToTick(250)).toBe(250);

    const sched100 = new WorkerRuntimeScheduler({
      runId: 'tick-100hz',
      timerCount: 4,
      tickHz: 100,
      post: () => {},
    });
    expect(sched100.msToTick(250)).toBe(25);
    expect(sched100.msToTick(15)).toBe(2); // ceil(1.5) = 2 ticks

    const startNearMax = 0xfffffff0;
    expect(sched.isTickExpired(startNearMax, 32, 0xfffffffc)).toBe(false); // elapsed = 12
    expect(sched.isTickExpired(startNearMax, 32, 0x00000008)).toBe(false); // wrapped, elapsed = 24
    expect(sched.isTickExpired(startNearMax, 32, 0x00000010)).toBe(true); // wrapped, elapsed = 32
    expect(sched.isTickExpired(startNearMax, 32, 0x00000025)).toBe(true); // wrapped, elapsed = 53
  });

  it('enforces entry-only singleton callbacks, universal central dispatch routing (on_button), 2-tier custom functions, and Lua nested local hoisting', () => {
    // 1. Entry-only singleton callbacks: placing `on_start` / `on_run` / `on_stop` in a companion script is an ERROR in BOTH Lua & Python
    setActiveHandleScripts(
      [
        {
          id: 'e_main',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start'],
          requiredScripts: [],
          dispatchBranches: [],
        },
        {
          id: 'e_sub',
          name: 'worker',
          isEntry: false,
          declaredEvents: ['on_run', 'on_stop'],
          requiredScripts: [],
          dispatchBranches: [],
        },
      ],
      'e_sub',
    );
    const companionSingletonWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_run',
            id: 'sub_run',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_print',
                  id: 'sub_p',
                  inputs: { VALUE: { block: { type: 'text', id: 'sub_t', fields: { TEXT: 'x' } } } },
                },
              },
            },
          },
        ],
      },
    });
    const subLua = backendRegistry.get('lua').generate(companionSingletonWs);
    const subPy = backendRegistry.get('python').generate(companionSingletonWs);
    expect(
      subLua.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('non-entry-singleton-on_run'),
      ),
    ).toBe(true);
    expect(
      subPy.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('non-entry-singleton-on_run'),
      ),
    ).toBe(true);
    companionSingletonWs.dispose();

    // 2. Universal central dispatch router: `on_button` split across `main` (A press) & `buttons` (B press)
    const buttonsWsJson = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_button',
            id: 'btn_b_hat',
            fields: { KEY: 'B', EDGE: 'press' },
            inputs: {
              BODY: {
                block: {
                  type: 'poly_print',
                  id: 'btn_b_p',
                  inputs: { VALUE: { block: { type: 'text', id: 'btn_b_t', fields: { TEXT: 'B_PRESSED' } } } },
                },
              },
            },
          },
        ],
      },
    };
    const mainBtnWsJson = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'btn_main_s',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_require_script',
                  id: 'btn_main_req',
                  fields: { SCRIPT: 'buttons' },
                },
              },
            },
          },
          {
            type: 'poly_on_button',
            id: 'btn_a_hat',
            fields: { KEY: 'A', EDGE: 'press' },
            inputs: {
              BODY: {
                block: {
                  type: 'poly_print',
                  id: 'btn_a_p',
                  inputs: { VALUE: { block: { type: 'text', id: 'btn_a_t', fields: { TEXT: 'A_PRESSED' } } } },
                },
              },
            },
          },
        ],
      },
    };
    const fakeBtnHdl = {
      id: 'h_btn',
      name: 'btn_vm',
      color: '#4f46e5',
      autoStart: true,
      capabilityConfigs: {},
      entryScriptId: 'b_main',
      activeScriptId: 'b_main',
      updatedAt: '',
      scripts: [
        { id: 'b_main', name: 'main', workspace: mainBtnWsJson, breakpoints: [], updatedAt: '' },
        { id: 'b_sub', name: 'buttons', workspace: buttonsWsJson, breakpoints: [], updatedAt: '' },
      ],
    };
    const btnMetas = buildHandleScriptsMeta(fakeBtnHdl);
    setActiveHandleScripts(btnMetas, 'b_sub');
    const bSubWs = loadWs(buttonsWsJson);
    const bSubLua = backendRegistry.get('lua').generate(bSubWs);
    const bSubPy = backendRegistry.get('python').generate(bSubWs);
    expect(bSubLua.diagnostics).toHaveLength(0);
    expect(bSubLua.code).toContain('function on_button_B_press(key, pressed)');
    expect(bSubLua.code).not.toContain('function on_button(key, pressed)');
    expect(bSubPy.code).toContain('def on_button_B_press(key, pressed):');
    expect(bSubPy.code).not.toContain('def on_button(key, pressed):');
    bSubWs.dispose();

    setActiveHandleScripts(btnMetas, 'b_main');
    const bMainWs = loadWs(mainBtnWsJson);
    const bMainLua = backendRegistry.get('lua').generate(bMainWs);
    const bMainPy = backendRegistry.get('python').generate(bMainWs);
    expect(bMainLua.diagnostics).toHaveLength(0);
    expect(bMainLua.code).toContain('require("buttons")');
    expect(bMainLua.code).toContain('function on_button(key, pressed)');
    expect(bMainLua.code).toContain('on_button_A_press(key, pressed)');
    expect(bMainLua.code).toContain('if on_button_B_press then on_button_B_press(key, pressed) end');
    expect(bMainPy.diagnostics).toHaveLength(0);
    expect(bMainPy.code).toContain('import buttons');
    expect(bMainPy.code).toContain('def on_button(key, pressed):');
    expect(bMainPy.code).toContain('on_button_A_press(key, pressed)');
    expect(bMainPy.code).toContain('_m.on_button_B_press(key, pressed)');
    bMainWs.dispose();

    // 3. Style A1 2-tier custom functions: private (`local function` / file `def`) vs cross-file shared (emitted ONLY in `shared.lua` / `shared.py`!)
    const utilsFnWsJson = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'procedures_defreturn',
            id: 'fn_pub',
            fields: { NAME: 'double_val' },
            extraState: { params: [{ name: 'n', id: 'p_n' }] },
            inputs: {
              RETURN: {
                block: {
                  type: 'math_arithmetic',
                  id: 'fn_mul',
                  fields: { OP: 'MULTIPLY' },
                  inputs: {
                    A: { block: { type: 'variables_get', id: 'fn_gn', fields: { VAR: { id: 'p_n' } } } },
                    B: { block: { type: 'math_number', id: 'fn_2', fields: { NUM: 2 } } },
                  },
                },
              },
            },
          },
          {
            type: 'procedures_defnoreturn',
            id: 'fn_priv',
            fields: { NAME: 'internal_helper' },
            inputs: {
              STACK: {
                block: {
                  type: 'poly_print',
                  id: 'fn_pp',
                  inputs: { VALUE: { block: { type: 'text', id: 'fn_pt', fields: { TEXT: 'priv' } } } },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: 'n', id: 'p_n' }],
    };
    const mainCallWsJson = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'mc_s',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_print',
                  id: 'mc_p',
                  inputs: {
                    VALUE: {
                      block: {
                        type: 'poly_call_shared_return',
                        id: 'mc_call',
                        extraState: {
                          scriptName: 'utils',
                          fnName: 'double_val',
                          params: ['n'],
                        },
                        inputs: {
                          ARG0: { block: { type: 'math_number', id: 'mc_21', fields: { NUM: 21 } } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    };
    const fnHdl = {
      id: 'h_fn',
      name: 'fn_vm',
      color: '#4f46e5',
      autoStart: true,
      capabilityConfigs: {},
      sharedVariables: [],
      sharedFunctions: ['double_val'],
      entryScriptId: 'f_main',
      activeScriptId: 'f_main',
      updatedAt: '',
      scripts: [
        { id: 'f_main', name: 'main', workspace: mainCallWsJson, breakpoints: [], updatedAt: '' },
        { id: 'f_utils', name: 'utils', workspace: utilsFnWsJson, breakpoints: [], updatedAt: '' },
      ],
    };
    const fnMetas = buildHandleScriptsMeta(fnHdl);
    setActiveHandleSharedFunctions(['double_val']);

    // `utils.lua` / `utils.py` suppress shared `double_val` and emit ONLY private `internal_helper`!
    setActiveHandleScripts(fnMetas, 'f_utils');
    const uWs = loadWs(utilsFnWsJson);
    const uLua = backendRegistry.get('lua').generate(uWs);
    const uPy = backendRegistry.get('python').generate(uWs);
    expect(uLua.code).not.toContain('double_val');
    expect(uLua.code).toContain('local function internal_helper()');
    expect(uPy.code).not.toContain('double_val');
    expect(uPy.code).toContain('def internal_helper():');
    uWs.dispose();

    // Unified Style A1 `shared.lua` & `shared.py` host `shared.double_val(n)`!
    const sharedLuaMod = buildHandleSharedModule(fnHdl, 'lua')!;
    const sharedPyMod = buildHandleSharedModule(fnHdl, 'python')!;
    expect(sharedLuaMod.fileName).toBe('shared.lua');
    expect(sharedLuaMod.source).toContain('local shared = {}');
    expect(sharedLuaMod.source).toContain('function shared.double_val(n)');
    expect(sharedLuaMod.source).toContain('return shared');
    expect(sharedPyMod.fileName).toBe('shared.py');
    expect(sharedPyMod.source).toContain('def double_val(n):');

    // `main.lua` & `main.py` auto-import `shared` and invoke `shared.double_val(21)`!
    setActiveHandleScripts(fnMetas, 'f_main');
    const mcWs = loadWs(mainCallWsJson);
    const mcLua = backendRegistry.get('lua').generate(mcWs);
    const mcPy = backendRegistry.get('python').generate(mcWs);
    expect(mcLua.diagnostics).toHaveLength(0);
    expect(mcLua.code).toContain('local shared = require("shared")');
    expect(mcLua.code).toContain('print(shared.double_val(21))');
    expect(mcPy.diagnostics).toHaveLength(0);
    expect(mcPy.code).toContain('import shared');
    expect(mcPy.code).toContain('print(shared.double_val(21))');
    expect(mcPy.debugCode).toContain('await _poly_call_mod("shared", "double_val", 21)');

    // Dangling shared function call check when `double_val` is un-shared
    setActiveHandleSharedFunctions([]);
    const danglingRes = backendRegistry.get('lua').generate(mcWs);
    expect(
      danglingRes.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('dangling-shared-fn-'),
      ),
    ).toBe(true);
    mcWs.dispose();

    // Shared function referencing a single-file private variable MUST be flagged as `error`!
    setActiveHandleSharedVariables([]);
    setActiveHandleSharedFunctions(['bad_shared']);
    const badSharedWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'procedures_defnoreturn',
            id: 'bs_def',
            fields: { NAME: 'bad_shared' },
            inputs: {
              STACK: {
                block: {
                  type: 'variables_set',
                  id: 'bs_set',
                  fields: { VAR: { id: 'v_priv_only' } },
                  inputs: { VALUE: { block: { type: 'math_number', id: 'bs_1', fields: { NUM: 1 } } } },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: 'priv_only', id: 'v_priv_only' }],
    });
    const badSharedRes = backendRegistry.get('lua').generate(badSharedWs);
    expect(
      badSharedRes.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('shared-fn-private-var-'),
      ),
    ).toBe(true);
    badSharedWs.dispose();

    // Python custom function precision `global` (no shotgun `global`), transitive `async def` + `await`,
    // and calling an async function from sync `on_run` emits `error`!
    setActiveHandleSharedVariables(null);
    setActiveHandleSharedFunctions([]);
    const pyProcWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'procedures_defnoreturn',
            id: 'pp_sync',
            fields: { NAME: 'read_only_fn' },
            inputs: {
              STACK: {
                block: {
                  type: 'poly_print',
                  id: 'pp_p',
                  inputs: {
                    VALUE: { block: { type: 'variables_get', id: 'pp_g', fields: { VAR: { id: 'v_ro' } } } },
                  },
                },
              },
            },
          },
          {
            type: 'procedures_defnoreturn',
            id: 'pp_async',
            fields: { NAME: 'blink_step' },
            inputs: {
              STACK: {
                block: {
                  type: 'variables_set',
                  id: 'pp_w',
                  fields: { VAR: { id: 'v_wr' } },
                  inputs: { VALUE: { block: { type: 'math_number', id: 'pp_5', fields: { NUM: 5 } } } },
                  next: {
                    block: {
                      type: 'poly_wait_ms',
                      id: 'pp_wait',
                      inputs: { MS: { shadow: { type: 'math_number', id: 'pp_ms', fields: { NUM: 20 } } } },
                    },
                  },
                },
              },
            },
          },
          {
            type: 'poly_on_start',
            id: 'pp_start',
            inputs: {
              BODY: {
                block: {
                  type: 'procedures_callnoreturn',
                  id: 'pp_call_ok',
                  extraState: { name: 'blink_step' },
                },
              },
            },
          },
          {
            type: 'poly_on_run',
            id: 'pp_run',
            inputs: {
              BODY: {
                block: {
                  type: 'procedures_callnoreturn',
                  id: 'pp_call_bad',
                  extraState: { name: 'blink_step' },
                },
              },
            },
          },
        ],
      },
      variables: [
        { name: 'ro_var', id: 'v_ro' },
        { name: 'wr_var', id: 'v_wr' },
      ],
    });
    const pyProcRes = backendRegistry.get('python').generate(pyProcWs);
    expect(pyProcRes.code).toContain('def read_only_fn():\n  print(ro_var)');
    expect(pyProcRes.code).not.toContain('global ro_var');
    expect(pyProcRes.code).toContain('async def blink_step():\n  global wr_var\n  wr_var = 5\n  await sleep_ms(20)');
    expect(pyProcRes.code).toContain('async def on_start():\n  await blink_step()');
    expect(
      pyProcRes.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id === 'async-call-in-callback-on_run-blink_step-pp_call_bad',
      ),
    ).toBe(true);
    pyProcWs.dispose();

    setActiveHandleScripts([], null);
    setActiveHandleSharedFunctions(null);

    // 4. Function-top hoisting of nested `poly_local_set` inside `if/else` in BOTH Lua & Python!
    const hoistWs = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'hs_s',
            inputs: {
              BODY: {
                block: {
                  type: 'poly_local_set',
                  id: 'hs_flat',
                  fields: { NAME: 'temp' },
                  inputs: { VALUE: { block: { type: 'math_number', id: 'hs_n', fields: { NUM: 42 } } } },
                  next: {
                    block: {
                      type: 'controls_if',
                      id: 'hs_if',
                      extraState: { hasElse: true },
                      inputs: {
                        IF0: {
                          block: {
                            type: 'logic_compare',
                            id: 'hs_cmp',
                            fields: { OP: 'GT' },
                            inputs: {
                              A: { block: { type: 'poly_local_get', id: 'hs_gt', fields: { NAME: 'temp' } } },
                              B: { block: { type: 'math_number', id: 'hs_30', fields: { NUM: 30 } } },
                            },
                          },
                        },
                        DO0: {
                          block: {
                            type: 'poly_local_set',
                            id: 'hs_msg1',
                            fields: { NAME: 'msg' },
                            inputs: { VALUE: { block: { type: 'text', id: 'hs_hot', fields: { TEXT: 'hot' } } } },
                          },
                        },
                        ELSE: {
                          block: {
                            type: 'poly_local_set',
                            id: 'hs_msg2',
                            fields: { NAME: 'msg' },
                            inputs: { VALUE: { block: { type: 'text', id: 'hs_cool', fields: { TEXT: 'cool' } } } },
                          },
                        },
                      },
                      next: {
                        block: {
                          type: 'poly_print',
                          id: 'hs_pr',
                          inputs: { VALUE: { block: { type: 'poly_local_get', id: 'hs_gm', fields: { NAME: 'msg' } } } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    });
    const hoistLua = backendRegistry.get('lua').generate(hoistWs);
    expect(hoistLua.code).toContain('function on_start()\n  local msg\n  local temp = 42');
    expect(hoistLua.code).not.toContain('local msg = ');
    expect(hoistLua.code).toContain("msg = 'hot'");
    expect(hoistLua.code).toContain("msg = 'cool'");
    const hoistPy = backendRegistry.get('python').generate(hoistWs);
    expect(hoistPy.code).toContain('async def on_start():\n  msg = None\n  temp = 42');
    hoistWs.dispose();
  });

  it('keeps explicit CompileContext passes 100% pure and restores live workspaceContextBridge state unconditionally', () => {
    setActiveChannelPoolConfig(RT_TIMERS_CAP, {
      count: 8,
      aliases: { '0': '主画布心跳' },
    });
    setActiveHandleSharedVariables(['canvas_shared']);

    const ws = loadWs({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'poly_on_start',
            id: 'ctx_s',
            inputs: {
              BODY: {
                block: {
                  type: 'variables_set',
                  id: 'ctx_set',
                  fields: { VAR: { id: 'v_iso' } },
                  inputs: {
                    VALUE: {
                      block: { type: 'math_number', id: 'ctx_n', fields: { NUM: 7 } },
                    },
                  },
                  next: {
                    block: {
                      type: 'poly_start_timer',
                      id: 'ctx_t0',
                      fields: { TIMER_ID: '0' },
                      inputs: {
                        PERIOD_MS: {
                          block: {
                            type: 'math_number',
                            id: 'ctx_ms',
                            fields: { NUM: 200 },
                          },
                        },
                        REPEAT: {
                          block: {
                            type: 'math_number',
                            id: 'ctx_rep',
                            fields: { NUM: 0 },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: 'isolated_flag', id: 'v_iso' }],
    });

    const isolatedCtx = {
      channelPoolConfigs: {
        [RT_TIMERS_CAP]: { count: 4, aliases: { '0': '隔离通道' } },
      },
      sharedVariables: ['isolated_flag'],
      handleScripts: [
        {
          id: 'iso_main',
          name: 'main',
          isEntry: true,
          declaredEvents: ['on_start'],
          requiredScripts: [],
        },
      ],
      currentScriptId: 'iso_main',
    };

    const luaRes = backendRegistry.get('lua').generate(ws, isolatedCtx);
    expect(luaRes.code).toContain('shared.isolated_flag = 7');
    expect(luaRes.code).toContain('T0: 隔离通道');

    const pyRes = backendRegistry.get('python').generate(ws, isolatedCtx);
    expect(pyRes.code).toContain('shared.isolated_flag = 7');
    expect(pyRes.code).toContain('T0: 隔离通道');

    // Previous live bridge state MUST remain completely intact!
    expect(getActiveChannelPoolConfig(RT_TIMERS_CAP).count).toBe(8);
    expect(getActiveChannelPoolConfig(RT_TIMERS_CAP).aliases['0']).toBe('主画布心跳');
    expect(getActiveHandleSharedVariables()).toEqual(['canvas_shared']);

    ws.dispose();
    setActiveHandleSharedVariables(null);
    setActiveChannelPoolConfig(RT_TIMERS_CAP, { count: 8, aliases: {} });
  });

  it('isolates multiple concurrent Blockly.Workspace instances via WeakMap (including Flyout targetWorkspace inheritance & zero cross-canvas pollution)', () => {
    const wsA = new Blockly.Workspace();
    const wsB = new Blockly.Workspace();
    try {
      bindWorkspaceContext(wsA, {
        channelPoolConfigs: {
          [RT_TIMERS_CAP]: { count: 4, aliases: { '0': 'A心跳' } },
        },
        enabledCapabilities: ['rt.lifecycle', RT_TIMERS_CAP],
        sharedVariables: ['flag_a'],
        sharedFunctions: ['fn_a'],
        handleScripts: [
          {
            id: 'a_main',
            name: 'main',
            isEntry: true,
            declaredEvents: ['on_start'],
            requiredScripts: [],
          },
          {
            id: 'a_mod',
            name: 'mod_a',
            isEntry: false,
            declaredEvents: [],
            requiredScripts: [],
          },
        ],
        currentScriptId: 'a_main',
      });

      bindWorkspaceContext(wsB, {
        channelPoolConfigs: {
          [RT_TIMERS_CAP]: { count: 6, aliases: { '0': 'B脉宽' } },
        },
        enabledCapabilities: ['rt.lifecycle', RT_TIMERS_CAP],
        sharedVariables: ['flag_b'],
        sharedFunctions: ['fn_b'],
        handleScripts: [
          {
            id: 'b_main',
            name: 'main',
            isEntry: true,
            declaredEvents: ['on_start'],
            requiredScripts: [],
          },
          {
            id: 'b_mod',
            name: 'mod_b',
            isEntry: false,
            declaredEvents: [],
            requiredScripts: [],
          },
        ],
        currentScriptId: 'b_main',
      });

      // 1. Direct WeakMap lookups stay 100% isolated between wsA and wsB
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsA).aliases['0']).toBe('A心跳');
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsB).aliases['0']).toBe('B脉宽');
      expect(getActiveHandleSharedVariables(wsA)).toEqual(['flag_a']);
      expect(getActiveHandleSharedVariables(wsB)).toEqual(['flag_b']);

      // 2. Flyout workspaces transparently inherit their owning targetWorkspace context
      const mockFlyoutA = { targetWorkspace: wsA } as unknown as Blockly.Workspace;
      const mockFlyoutB = { targetWorkspace: wsB } as unknown as Blockly.Workspace;
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, mockFlyoutA).aliases['0']).toBe('A心跳');
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, mockFlyoutB).aliases['0']).toBe('B脉宽');
      expect(getSiblingScriptDropdownOptions(undefined, mockFlyoutA)).toEqual([
        ['mod_a', 'mod_a'],
      ]);
      expect(getSiblingScriptDropdownOptions(undefined, mockFlyoutB)).toEqual([
        ['mod_b', 'mod_b'],
      ]);

      // 3. ChannelIdFieldDropdown & ScriptNameFieldDropdown pick up their workspace's WeakMap
      //    context immediately on setSourceBlock (zero global ambient state!)
      const makeSampleJson = (varName: string, varId: string) => ({
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'poly_on_start',
              id: `start_${varId}`,
              inputs: {
                BODY: {
                  block: {
                    type: 'variables_set',
                    id: `set_${varId}`,
                    fields: { VAR: { id: varId } },
                    inputs: {
                      VALUE: {
                        block: { type: 'math_number', id: `num_${varId}`, fields: { NUM: 1 } },
                      },
                    },
                    next: {
                      block: {
                        type: 'poly_start_timer',
                        id: `tm_${varId}`,
                        fields: { TIMER_ID: '0' },
                        inputs: {
                          PERIOD_MS: {
                            block: { type: 'math_number', id: `ms_${varId}`, fields: { NUM: 100 } },
                          },
                          REPEAT: {
                            block: { type: 'math_number', id: `rep_${varId}`, fields: { NUM: 0 } },
                          },
                        },
                        next: {
                          block: {
                            type: 'poly_require_script',
                            id: `req_${varId}`,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
        variables: [{ name: varName, id: varId }],
      });

      Blockly.serialization.workspaces.load(makeSampleJson('flag_a', 'va'), wsA);
      Blockly.serialization.workspaces.load(makeSampleJson('flag_b', 'vb'), wsB);

      const timerBlockA = wsA.getBlockById('tm_va')!;
      const timerBlockB = wsB.getBlockById('tm_vb')!;
      expect(timerBlockA.getField('TIMER_ID')?.getText()).toContain('A心跳');
      expect(timerBlockB.getField('TIMER_ID')?.getText()).toContain('B脉宽');

      const reqBlockA = wsA.getBlockById('req_va')!;
      const reqBlockB = wsB.getBlockById('req_vb')!;
      expect(reqBlockA.getFieldValue('SCRIPT')).toBe('mod_a');
      expect(reqBlockB.getFieldValue('SCRIPT')).toBe('mod_b');

      // 4. Interleaved compilation across Lua / Python / JS stays 100% isolated
      const luaA = backendRegistry.get('lua').generate(wsA).code;
      const luaB = backendRegistry.get('lua').generate(wsB).code;
      expect(luaA).toContain('shared.flag_a = 1');
      expect(luaA).toContain('T0: A心跳');
      expect(luaA).toContain('require("mod_a")');
      expect(luaA).not.toContain('B脉宽');

      expect(luaB).toContain('shared.flag_b = 1');
      expect(luaB).toContain('T0: B脉宽');
      expect(luaB).toContain('require("mod_b")');
      expect(luaB).not.toContain('A心跳');

      const pyA = backendRegistry.get('python').generate(wsA).code;
      const jsB = backendRegistry.get('js').generate(wsB).code;
      expect(pyA).toContain('shared.flag_a = 1');
      expect(pyA).toContain('T0: A心跳');
      expect(jsB).toContain('shared.flag_b = 1');
      expect(jsB).toContain('T0: B脉宽');

      // 5. patchWorkspaceContext & withWorkspaceCompileContext on wsA NEVER leak into wsB
      patchWorkspaceContext(wsA, {
        channelPoolConfigs: {
          [RT_TIMERS_CAP]: { count: 4, aliases: { '0': 'A新别名' } },
        },
      });
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsA).aliases['0']).toBe('A新别名');
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsB).aliases['0']).toBe('B脉宽');

      withWorkspaceCompileContext(
        wsA,
        {
          channelPoolConfigs: {
            [RT_TIMERS_CAP]: { count: 2, aliases: { '0': 'A临时覆盖' } },
          },
        },
        () => {
          expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsA).aliases['0']).toBe('A临时覆盖');
          expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsB).aliases['0']).toBe('B脉宽');
        },
      );
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsA).aliases['0']).toBe('A新别名');
      expect(getActiveChannelPoolConfig(RT_TIMERS_CAP, 8, wsB).aliases['0']).toBe('B脉宽');
    } finally {
      wsA.dispose();
      wsB.dispose();
    }
  });

  it('upgrades variables & local variables via official fieldRegistry (ScopedFieldVariable + LocalVarFieldDropdown) and auto-reconciles cross-file shared function call signatures', () => {
    const ws = new Blockly.Workspace();
    try {
      bindWorkspaceContext(ws, {
        sharedVariables: ['led_on'],
        sharedFunctions: ['calc'],
        handleScripts: [
          {
            id: 'scr_main',
            name: 'main',
            isEntry: true,
            declaredEvents: ['on_start'],
            requiredScripts: [],
          },
          {
            id: 'scr_utils',
            name: 'utils',
            isEntry: false,
            declaredEvents: [],
            requiredScripts: [],
            declaredFunctions: [
              {
                name: 'calc',
                params: ['a', 'b'],
                hasReturn: true,
                scriptId: 'scr_utils',
                scriptName: 'utils',
              },
            ],
          },
        ],
        currentScriptId: 'scr_main',
      });

      Blockly.serialization.workspaces.load(
        {
          blocks: {
            languageVersion: 0,
            blocks: [
              {
                type: 'poly_on_start',
                id: 'st_scope',
                inputs: {
                  BODY: {
                    block: {
                      type: 'variables_set',
                      id: 'set_sh',
                      fields: { VAR: { id: 'v_led' } },
                      inputs: {
                        VALUE: { block: { type: 'logic_boolean', id: 'b1', fields: { BOOL: 'TRUE' } } },
                      },
                      next: {
                        block: {
                          type: 'variables_set',
                          id: 'set_file',
                          fields: { VAR: { id: 'v_cnt' } },
                          inputs: {
                            VALUE: {
                              block: {
                                type: 'poly_call_shared_return',
                                id: 'call_sh',
                                // Outdated 1-arg snapshot; utils.calc now takes ['a', 'b']!
                                extraState: {
                                  scriptName: 'old_utils',
                                  fnName: 'calc',
                                  params: ['a'],
                                },
                                inputs: {
                                  ARG0: { block: { type: 'math_number', id: 'n7', fields: { NUM: 7 } } },
                                },
                              },
                            },
                          },
                          next: {
                            block: {
                              type: 'poly_local_set',
                              id: 'loc1',
                              fields: { NAME: 'cur_temp' },
                              inputs: {
                                VALUE: { block: { type: 'math_number', id: 'n25', fields: { NUM: 25 } } },
                              },
                              next: {
                                block: {
                                  type: 'poly_local_set',
                                  id: 'loc2',
                                  fields: { NAME: 'delta' },
                                  inputs: {
                                    VALUE: {
                                      block: {
                                        type: 'poly_local_get',
                                        id: 'loc_get',
                                        fields: { NAME: 'cur_temp' },
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                type: 'procedures_defnoreturn',
                id: 'fn_shadow',
                fields: { NAME: 'shadow_fn' },
                extraState: { params: [{ name: 'led_on', id: 'v_led' }] },
                inputs: {
                  STACK: {
                    block: {
                      type: 'poly_print',
                      id: 'p_sh',
                      inputs: {
                        VALUE: {
                          block: {
                            type: 'variables_get',
                            id: 'get_shadowed',
                            fields: { VAR: { id: 'v_led' } },
                          },
                        },
                      },
                      next: {
                        block: {
                          type: 'poly_local_set',
                          id: 'loc_other',
                          fields: { NAME: 'other_scope_var' },
                          inputs: {
                            VALUE: { block: { type: 'math_number', id: 'n1', fields: { NUM: 1 } } },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
          variables: [
            { name: 'led_on', id: 'v_led' },
            { name: 'count', id: 'v_cnt' },
          ],
        },
        ws,
      );

      // 1. ScopedFieldVariable visual pill badge & grouped dropdown
      const shField = ws.getBlockById('set_sh')!.getField('VAR') as ScopedFieldVariable;
      const fileField = ws.getBlockById('set_file')!.getField('VAR') as ScopedFieldVariable;
      const shadowedField = ws.getBlockById('get_shadowed')!.getField('VAR') as ScopedFieldVariable;
      expect(shField).toBeInstanceOf(ScopedFieldVariable);
      expect(shField).toBeInstanceOf(Blockly.FieldVariable);
      expect(shField.getText()).toBe('led_on'); // raw variable name preserved
      expect((shField as unknown as { getDisplayText_: () => string }).getDisplayText_()).toBe('shared.led_on');
      expect((fileField as unknown as { getDisplayText_: () => string }).getDisplayText_()).toBe('count');
      // Formal procedure param shadows shared variable -> no `shared.` badge!
      expect((shadowedField as unknown as { getDisplayText_: () => string }).getDisplayText_()).toBe('led_on');

      const varDropdownOpts = shField.getOptions(false);
      expect(varDropdownOpts[0]).toEqual(['shared.led_on · 跨文件', 'v_led']);
      expect(varDropdownOpts[1]).toEqual(['count · 本文件', 'v_cnt']);

      // 2. LocalVarFieldDropdown dynamically scopes options to enclosing callback only
      const locGetField = ws.getBlockById('loc_get')!.getField('NAME') as LocalVarFieldDropdown;
      expect(locGetField).toBeInstanceOf(LocalVarFieldDropdown);
      expect(locGetField.getValue()).toBe('cur_temp');
      const locOpts = locGetField.getOptions(false);
      const locValues = locOpts.map((o) => (Array.isArray(o) ? o[1] : ''));
      expect(locValues).toContain('cur_temp');
      expect(locValues).toContain('delta');
      expect(locValues).toContain(NEW_LOCAL_VAR_SENTINEL);
      expect(locValues).not.toContain('other_scope_var');

      // 3. Reconciling cross-file shared function call slots upgrades `calc(a)` -> `calc(a, b)`
      //    while preserving connected `ARG0 = 7`!
      const changed = reconcileSharedCallBlocks(ws);
      expect(changed).toBe(true);
      const callBlk = ws.getBlockById('call_sh')!;
      expect(callBlk.getInput('ARG0')?.connection?.targetBlock()?.id).toBe('n7');
      expect(callBlk.getInput('ARG1')).not.toBeNull();
      expect(callBlk.getInput('ARG1')?.fieldRow[0]?.getValue()).toBe('b:');
      expect(backendRegistry.get('lua').generate(ws).code).toContain('shared.calc(7, nil)');
      expect(backendRegistry.get('python').generate(ws).code).toContain('shared.calc(7, None)');
      expect(backendRegistry.get('js').generate(ws).code).toContain('shared.calc(7, null)');

      // 4. Live rename + JSON handle rename propagation
      expect(renameSharedCallBlocksInWorkspace(ws, 'calc', 'compute')).toBe(true);
      expect(backendRegistry.get('lua').generate(ws).code).toContain('shared.compute(7, nil)');

      const saved = Blockly.serialization.workspaces.save(ws) as Record<string, unknown>;
      const fakeHandle = {
        id: 'h1',
        name: 'vm',
        color: '#4f46e5',
        autoStart: true,
        capabilityConfigs: {},
        sharedVariables: ['led_on'],
        sharedFunctions: ['compute'],
        entryScriptId: 'scr_main',
        activeScriptId: 'scr_main',
        scripts: [
          {
            id: 'scr_main',
            name: 'main',
            workspace: saved,
            breakpoints: [],
            updatedAt: '',
          },
        ],
        updatedAt: '',
      };
      const renamedHandle = renameSharedFunctionCallsInHandle(fakeHandle, 'compute', 'evaluate');
      expect(JSON.stringify(renamedHandle.scripts[0].workspace)).toContain('"fnName":"evaluate"');

      // 5. Missing/unshared function sets a non-destructive warning without deleting block
      const warnSpy = vi.spyOn(callBlk, 'setWarningText');
      patchWorkspaceContext(ws, { sharedFunctions: [] });
      reconcileSharedCallBlocks(ws);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('未定义或已转为私有函数'),
      );
      warnSpy.mockRestore();
    } finally {
      ws.dispose();
    }
  });

  it('Adversarial edge cases: dynamic param-shadow repaint, scope-wide local rename, undeclared local error, disposed-block guard & nested shared-to-shared reconciliation', async () => {
    const ws = new Blockly.Workspace();
    try {
      bindWorkspaceContext(ws, {
        sharedVariables: ['led_on'],
        sharedFunctions: ['calc', 'wrapper'],
        currentScriptId: 'scr_main',
        handleScripts: [
          {
            id: 'scr_main',
            name: 'main',
            isEntry: true,
            declaredEvents: ['on_start'],
            requiredScripts: [],
            declaredFunctions: [],
          },
          {
            id: 'scr_utils',
            name: 'utils',
            isEntry: false,
            declaredEvents: [],
            requiredScripts: [],
            declaredFunctions: [
              {
                name: 'calc',
                params: ['a', 'b'],
                hasReturn: true,
                scriptId: 'scr_utils',
                scriptName: 'utils',
              },
            ],
          },
        ],
      });

      Blockly.serialization.workspaces.load(
        {
          blocks: {
            languageVersion: 0,
            blocks: [
              {
                type: 'poly_on_start',
                id: 'st_adv',
                inputs: {
                  BODY: {
                    block: {
                      type: 'poly_local_set',
                      id: 'loc_set_main',
                      fields: { NAME: 'cur_temp' },
                      inputs: {
                        VALUE: { block: { type: 'math_number', id: 'n10', fields: { NUM: 10 } } },
                      },
                      next: {
                        block: {
                          type: 'poly_print',
                          id: 'pr_loc',
                          inputs: {
                            VALUE: {
                              block: {
                                type: 'poly_local_get',
                                id: 'loc_get_main',
                                fields: { NAME: 'cur_temp' },
                              },
                            },
                          },
                          next: {
                            block: {
                              type: 'poly_print',
                              id: 'pr_sh_movable',
                              inputs: {
                                VALUE: {
                                  block: {
                                    type: 'variables_get',
                                    id: 'get_movable',
                                    fields: { VAR: { id: 'v_led' } },
                                  },
                                },
                              },
                              next: {
                                block: {
                                  // Statement call block calling a return-value shared fn -> return mismatch error!
                                  type: 'poly_call_shared_noreturn',
                                  id: 'call_mismatch',
                                  extraState: {
                                    scriptName: 'old_name',
                                    fnName: 'calc',
                                    params: ['a'],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                type: 'procedures_defnoreturn',
                id: 'fn_param_host',
                fields: { NAME: 'host_fn' },
                extraState: { params: [{ name: 'led_on', id: 'v_led' }] },
                inputs: {
                  STACK: {
                    block: {
                      type: 'poly_local_set',
                      id: 'loc_set_other_scope',
                      fields: { NAME: 'cur_temp' },
                      inputs: {
                        VALUE: { block: { type: 'math_number', id: 'n2', fields: { NUM: 2 } } },
                      },
                    },
                  },
                },
              },
            ],
          },
          variables: [{ name: 'led_on', id: 'v_led' }],
        },
        ws,
      );

      // 1. Dynamic param-shadowing repaint when moving a shared var block INTO & OUT OF a procedure
      const movableBlk = ws.getBlockById('get_movable')!;
      const movableField = movableBlk.getField('VAR') as ScopedFieldVariable;
      const rerenderSpy = vi.spyOn(movableField, 'forceRerender');
      const getDisp = () =>
        (movableField as unknown as { getDisplayText_: () => string }).getDisplayText_();

      expect(getDisp()).toBe('shared.led_on');
      expect(movableField.getOptions(false)[0]).toEqual(['shared.led_on · 跨文件', 'v_led']);

      // Move the `poly_print(get_movable)` block INTO `host_fn(led_on)`
      const prMovable = ws.getBlockById('pr_sh_movable')!;
      prMovable.unplug(true);
      const otherScopeLoc = ws.getBlockById('loc_set_other_scope')!;
      otherScopeLoc.nextConnection!.connect(prMovable.previousConnection!);
      repaintScopedVariableFieldsInSubtree(prMovable);

      expect(rerenderSpy).toHaveBeenCalled();
      expect(getDisp()).toBe('led_on');
      expect(movableField.getOptions(false)[0]).toEqual(['led_on · 函数形参', 'v_led']);
      expect(
        (movableField as unknown as { selectedOption?: [string, string] }).selectedOption?.[0],
      ).toBe('led_on · 函数形参');

      // Move it back out to top-level -> badge & cached selectedOption/ARIA restore to `shared.led_on`
      prMovable.unplug(false);
      repaintScopedVariableFieldsInSubtree(prMovable);
      expect(getDisp()).toBe('shared.led_on');
      expect(
        (movableField as unknown as { selectedOption?: [string, string] }).selectedOption?.[0],
      ).toBe('shared.led_on · 跨文件');
      rerenderSpy.mockRestore();

      // 1b. Blockly v13 compatibility fix for `@blockly/block-plus-minus` procedure param editing:
      //     editing param `x` -> `t` -> `led_on` must NOT throw `deleteVariableById is not a function`
      //     and must clean up temporary intermediate variables (`x`, `t`) without leaving orphans!
      const pmProc = ws.newBlock('procedures_defnoreturn') as Blockly.Block & {
        addArg_?: () => void;
        argData_?: Array<{ argId: string; model: Blockly.IVariableModel<Blockly.IVariableState> }>;
      };
      pmProc.addArg_?.();
      const addedArg = pmProc.argData_?.[0];
      expect(addedArg).toBeDefined();
      const paramField = pmProc.getField(addedArg!.argId) as Blockly.FieldTextInput & {
        onFinishEditing_?: (v: string) => void;
      };
      const origTempVarName = addedArg!.model.getName();
      expect(origTempVarName).toBe('x');
      // Simulate typing `t` then `led_on` then committing edit
      paramField.setValue('t');
      paramField.setValue('led_on');
      expect(() => paramField.onFinishEditing_?.('led_on')).not.toThrow();
      expect(ws.getVariableMap().getVariable('x', '')).toBeNull();
      expect(ws.getVariableMap().getVariable('t', '')).toBeNull();
      expect(ws.getVariableMap().getVariable('led_on', '')).not.toBeNull();
      pmProc.dispose(false);

      // 2. Scope-wide atomic local rename updates BOTH set & get in `on_start`, untouched in `host_fn`
      //    and single-step Undo reverts BOTH atomically!
      const locSetMain = ws.getBlockById('loc_set_main')!;
      const locGetMain = ws.getBlockById('loc_get_main')!;
      const locSetField = locSetMain.getField('NAME') as LocalVarFieldDropdown;
      const locMenuVals = locSetField
        .getOptions(false)
        .map((o) => (Array.isArray(o) ? o[1] : ''));
      expect(locMenuVals).toContain(RENAME_LOCAL_VAR_SENTINEL);

      const flushBlocklyEvents = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => setTimeout(resolve, 0)),
        );

      await flushBlocklyEvents();
      ws.clearUndo();
      locSetField.setValue('solo_temp');
      await flushBlocklyEvents();
      expect(locSetMain.getFieldValue('NAME')).toBe('solo_temp');
      expect(ws.getUndoStack().length).toBe(1);
      ws.undo(false);
      await flushBlocklyEvents();
      expect(locSetMain.getFieldValue('NAME')).toBe('cur_temp');

      ws.clearUndo();
      const countRenamed = renameLocalVarInEnclosingScope(
        locSetMain,
        'cur_temp',
        'tmp_reading',
      );
      await flushBlocklyEvents();
      expect(countRenamed).toBe(2);
      expect(locSetMain.getFieldValue('NAME')).toBe('tmp_reading');
      expect(locGetMain.getFieldValue('NAME')).toBe('tmp_reading');
      expect(otherScopeLoc.getFieldValue('NAME')).toBe('cur_temp');
      // Atomic single-step Undo restores BOTH blocks in one call, Redo reapplies both
      ws.undo(false);
      await flushBlocklyEvents();
      expect(locSetMain.getFieldValue('NAME')).toBe('cur_temp');
      expect(locGetMain.getFieldValue('NAME')).toBe('cur_temp');
      ws.undo(true);
      await flushBlocklyEvents();
      expect(locSetMain.getFieldValue('NAME')).toBe('tmp_reading');
      expect(locGetMain.getFieldValue('NAME')).toBe('tmp_reading');

      // 3. Static diagnostics catch BOTH:
      //    (a) return-kind mismatch on `poly_call_shared_noreturn` calling return-fn `calc`
      //    (b) undeclared local variable read when ONLY `poly_local_set` is changed away
      const diagBefore = backendRegistry.get('lua').generate(ws).diagnostics;
      expect(
        diagBefore.some(
          (d) =>
            d.severity === 'error' &&
            d.id.startsWith('shared-fn-return-mismatch-calc'),
        ),
      ).toBe(true);
      expect(
        diagBefore.some((d) => d.id.startsWith('undeclared-local-get-')),
      ).toBe(false);

      // Mutate ONLY `poly_local_set` to `other_name`, leaving `poly_local_get` dangling on `tmp_reading`
      locSetMain.setFieldValue('other_name', 'NAME');
      const diagAfter = backendRegistry.get('lua').generate(ws).diagnostics;
      expect(
        diagAfter.some(
          (d) =>
            d.severity === 'error' &&
            d.id.startsWith('undeclared-local-get-tmp_reading'),
        ),
      ).toBe(true);

      // Self-initializing `poly_local_set('solo', VALUE: poly_local_get('solo'))` must ALSO flag error
      const soloSet = ws.newBlock('poly_local_set');
      soloSet.setFieldValue('solo', 'NAME');
      const soloGet = ws.newBlock('poly_local_get');
      soloGet.setFieldValue('solo', 'NAME');
      soloSet.getInput('VALUE')!.connection!.connect(soloGet.outputConnection!);
      const diagSelf = backendRegistry.get('lua').generate(ws).diagnostics;
      expect(
        diagSelf.some(
          (d) =>
            d.severity === 'error' &&
            d.id.startsWith('undeclared-local-get-solo'),
        ),
      ).toBe(true);

      // 4. Live scriptName fallback resolves exact current script name ('utils'), NOT 'shared'
      patchWorkspaceContext(ws, {
        currentScriptId: 'scr_utils',
        sharedFunctions: ['host_fn'],
        handleScripts: [
          {
            id: 'scr_utils',
            name: 'utils',
            isEntry: false,
            declaredEvents: [],
            requiredScripts: [],
            declaredFunctions: [], // stale metadata before refresh
          },
        ],
      });
      const liveCall = ws.newBlock('poly_call_shared_noreturn') as Blockly.Block & {
        sharedFnMeta_?: { scriptName: string; fnName: string; params: string[] };
        loadExtraState?: (s: Record<string, unknown>) => void;
      };
      liveCall.loadExtraState?.({ scriptName: 'stale', fnName: 'host_fn', params: [] });
      expect(reconcileSharedCallBlocks(ws)).toBe(true);
      expect(liveCall.sharedFnMeta_?.scriptName).toBe('utils');
      expect(liveCall.sharedFnMeta_?.params).toEqual(['led_on']);

      // 5. Async prompt callback after block/workspace disposal must NOT throw
      let capturedCb: ((v: string | null) => void) | null = null;
      const prevPrompt = Blockly.dialog.prompt;
      Blockly.dialog.setPrompt((_msg, _def, cb) => {
        capturedCb = cb;
      });
      try {
        locSetField.setValue(NEW_LOCAL_VAR_SENTINEL);
        await new Promise((r) => setTimeout(r, 15));
        expect(capturedCb).not.toBeNull();
        // Dispose block BEFORE user submits modal
        ws.dispose();
        expect(() => capturedCb?.('after_dispose')).not.toThrow();
      } finally {
        Blockly.dialog.setPrompt(prevPrompt);
      }
    } finally {
      if (!ws.rendered) {
        try {
          ws.dispose();
        } catch {
          // already disposed in step 5
        }
      }
    }

    // 6. `compileSharedProcedure` reconciles nested `poly_call_shared_*` inside `shared.<ext>`
    const twoFnHandle = {
      id: 'h_nested_sh',
      name: 'vm',
      color: '#4f46e5',
      autoStart: true,
      capabilityConfigs: {},
      sharedVariables: [],
      sharedFunctions: ['calc', 'wrapper'],
      entryScriptId: 'scr_helper',
      activeScriptId: 'scr_helper',
      scripts: [
        {
          id: 'scr_utils',
          name: 'utils',
          breakpoints: [],
          updatedAt: '',
          workspace: {
            blocks: {
              languageVersion: 0,
              blocks: [
                {
                  type: 'procedures_defreturn',
                  id: 'def_calc',
                  fields: { NAME: 'calc' },
                  extraState: {
                    params: [
                      { name: 'a', id: 'va' },
                      { name: 'b', id: 'vb' },
                    ],
                  },
                  inputs: {
                    RETURN: { block: { type: 'variables_get', id: 'ga', fields: { VAR: { id: 'va' } } } },
                  },
                },
              ],
            },
            variables: [
              { name: 'a', id: 'va' },
              { name: 'b', id: 'vb' },
            ],
          },
        },
        {
          id: 'scr_helper',
          name: 'helper',
          breakpoints: [],
          updatedAt: '',
          workspace: {
            blocks: {
              languageVersion: 0,
              blocks: [
                {
                  type: 'procedures_defreturn',
                  id: 'def_wrap',
                  fields: { NAME: 'wrapper' },
                  inputs: {
                    RETURN: {
                      block: {
                        type: 'poly_call_shared_return',
                        id: 'nested_call_calc',
                        // Stale 1-param snapshot while utils.calc now takes 2 params ['a', 'b']!
                        extraState: {
                          scriptName: 'old_utils',
                          fnName: 'calc',
                          params: ['a'],
                        },
                        inputs: {
                          ARG0: { block: { type: 'math_number', id: 'n7', fields: { NUM: 7 } } },
                        },
                      },
                    },
                  },
                },
              ],
            },
            variables: [],
          },
        },
      ],
      updatedAt: '',
    };

    const sharedLua = buildHandleSharedModule(twoFnHandle, 'lua');
    const sharedPy = buildHandleSharedModule(twoFnHandle, 'python');
    const sharedJs = buildHandleSharedModule(twoFnHandle, 'js');
    expect(sharedLua?.source).toContain('shared.calc(7, nil)');
    expect(sharedPy?.source).toContain('calc(7, None)');
    expect(sharedJs?.source).toContain('calc(7, null)');
  });
});
