/**
 * HERA Plant Monitoring – Data Source
 * 5-Day Rolling Window: T-3 days past, T+2 days future
 * NOW = 72.0h (end of Day 3 / Wednesday)
 */
(function (global) {
    const DEMO_NOW_TIME = 72.0;    // Wednesday Ends (72h) -> 3 Days Past, 2 Days Future
    const HOURS_IN_WINDOW = 120;   // 5 Days * 24h
    const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']; // 5 Day rolling
    const VIRYA_COLOR = '#10b981';
    const MESSER_COLOR = '#3b82f6';
    const GAS_COLOR = '#f59e0b'; // Amber for Gas Injection
    const OP_MODES = { 0: 'IDLE (0)', 3: 'CONNECTED (3)', 6: 'FILLING (6)', 7: 'ESD (7)', 8: 'FILL_DONE (8)', 12: 'VEH_LEAVING (12)' };

    // ─── Helpers ──────────────────────────────────────────────────────
    function fmtTime(decimal) {
        const d = Math.min(Math.floor(decimal / 24), 4);
        const h = Math.floor(decimal % 24);
        const m = Math.round(((decimal % 24) - h) * 60);
        return `${DAYS[d]} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    function generatePlate() {
        const C = 'ABCDEFGHJKLMNPRSTUVWXYZ';
        const L = () => C[Math.floor(Math.random() * C.length)];
        const N = () => Math.floor(Math.random() * 10);
        return `${N()}-${L()}${L()}${L()}-${N()}${N()}${N()}`;
    }

    function generatePlanCurve(start, end, targetVal) {
        const pts = [], fs = start + 0.25, fe = end - 0.25;
        for (let t = start; t <= end + 0.01; t += 0.05) {
            let v = 0;
            if (t >= fs && t <= fe) {
                if (t < fs + 0.1) v = targetVal * ((t - fs) / 0.1);
                else if (t > fe - 0.1) v = targetVal * Math.max(0, (fe - t) / 0.1);
                else v = targetVal;
            }
            pts.push({ h: t, v: Math.max(0, v) });
        }
        return pts;
    }

    function generateActualPoints(start, end, maxVal, isCrash = false, isActive = false) {
        const pts = [], cut = isActive ? Math.min(end, DEMO_NOW_TIME) : end;
        for (let t = start; t <= cut + 0.01; t += 0.05) {
            let v = maxVal;
            if (t < start + 0.2) v = maxVal * ((t - start) / 0.2);
            if (!isCrash && !isActive && t > end - 0.2) v = maxVal * ((end - t) / 0.2);
            if (isCrash && t > end - 0.25) v = 0;
            v += (Math.random() - 0.5) * 0.015; // Scale noise for MW
            pts.push({ h: t, v: Math.max(0, v) });
        }
        return pts;
    }

    // ─── Signal Log Generator ─────────────────────────────────────────
    function generateCompleteLogs(bayId, startTime, actDur, offtaker, type) {
        const logs = [];
        const bay = `dispenser_${bayId}`;

        const add = (pct, src, sig, val, desc = '') => {
            const absT = startTime + (pct * actDur);
            if (absT > DEMO_NOW_TIME) return;
            logs.push({ t: fmtTime(absT), rawT: absT, src, sig, val, desc });
        };

        // ── ACS Sequence ─────────────────────
        add(0.000, 'ACS', 'acs_driver_on_site', true);

        if (type === 'NOSHOW') {
            add(0.333, 'STEERING', 'alert_no_show', true);
            return logs;
        }
        add(0.010, 'ACS', 'acs_gate_is_open', true);
        add(0.020, 'ACS', 'acs_traffic_light', 'GREEN');

        // ── Dispenser State Machine Sequence ──
        // State: IDLE (0)
        add(0.025, 'PLANT', `${bay}_operating_mode`, 0);

        // State: WAIT_DROP (1)
        add(0.030, 'PLANT', `${bay}_operating_mode`, 1);
        add(0.035, 'PLANT', `${bay}_light_drop_on_echo`, true);

        // State: VEH_APPROACH (2)
        add(0.040, 'PLANT', `${bay}_operating_mode`, 2);
        add(0.045, 'PLANT', `${bay}_trailer_is_in_position`, false);
        add(0.050, 'PLANT', `${bay}_trailer_is_in_position`, true);

        // State: CONNECTED (3)
        add(0.060, 'PLANT', `${bay}_operating_mode`, 3);
        add(0.070, 'PLANT', `${bay}_connected`, true);

        // State: READY (4)
        add(0.080, 'PLANT', `${bay}_operating_mode`, 4);
        add(0.090, 'PLANT', `${bay}_ready_to_fill`, true);

        // State: AUTHORIZED (5)
        add(0.100, 'STEERING', `${bay}_dispensing_auth`, true); // From steering
        add(0.110, 'PLANT', `${bay}_operating_mode`, 5);

        // State: FILLING (6) - Begins pumping H2. Matches power chart ramp-up at 15%.
        add(0.120, 'PLANT', `${bay}_operating_mode`, 6);
        add(0.125, 'PLANT', `${bay}_filling`, true);

        if (type === 'ESD') {
            // State: PAUSED (7) - ESD triggers pause/failure halfway through
            add(0.500, 'PLANT', `${bay}_system_in_ESD`, true);
            add(0.510, 'PLANT', `${bay}_operating_mode`, 7);

            // State: VEH_LEAVING (12)
            add(0.600, 'PLANT', `${bay}_operating_mode`, 12);
            add(0.650, 'PLANT', `${bay}_trailer_is_in_position`, false);
        } else if (type !== 'ACTIVE') {
            // State: FILL_DONE (8) - Pumping finishes. Matches power chart ramp-down end at 85%.
            add(0.850, 'PLANT', `${bay}_filling`, false);
            add(0.860, 'PLANT', `${bay}_fill_profile_complete`, true);
            add(0.870, 'PLANT', `${bay}_operating_mode`, 8);

            // State: WAIT_DISCON (9)
            add(0.890, 'PLANT', `${bay}_operating_mode`, 9);

            // State: WAIT_PICK (10)
            add(0.910, 'PLANT', `${bay}_operating_mode`, 10);
            add(0.920, 'PLANT', `${bay}_light_pick_on_echo`, true);

            // State: DISCONNECT (11)
            add(0.950, 'PLANT', `${bay}_operating_mode`, 11);
            add(0.960, 'PLANT', `${bay}_disconnected`, true);

            // State: VEH_LEAVING (12)
            add(0.980, 'PLANT', `${bay}_operating_mode`, 12);
            add(0.990, 'PLANT', `${bay}_trailer_is_in_position`, false);
        }

        if (type !== 'ACTIVE') {
            // ── ACS Exit Sequence ────────────────
            add(0.995, 'ACS', 'acs_gate_is_open', true, 'Access gate opened for exiting truck');
        }

        return logs;
    }

    // ─── Weekly Schedule Generator ────────────────────────────────────
    function generateWeeklySchedule(bayId) {
        const planEvents = [], actualBlocks = [], sessions = {};

        for (let day = 0; day < 5; day++) {
            const off0 = day * 24;
            const slots = [];

            // Generate deterministic use-cases for user verification
            if (bayId === 1 && day === 1) {
                // Guaranteed Past NO_SHOW
                slots.push({ h: 8.0, dur: 3.0, off: 'virya', forcedType: 'NOSHOW' });
            } else if (bayId === 3 && day === 2) {
                // Guaranteed IN_PROGRESS active truck bridging over DEMO_NOW_TIME (72.0)
                // Day 2 represents Wed (48h-72h). Start 70.5h, end 74.0h.
                slots.push({ h: 22.5, dur: 3.5, off: 'messer', forcedType: 'ACTIVE' });
            } else if (day === 0 && bayId === 2) {
                // Guaranteed Past ESD failure
                slots.push({ h: 10.0, dur: 3.0, off: 'virya', forcedType: 'ESD' });
            } else {
                // Randomized load for other periods
                if (Math.random() > 0.1) slots.push({ h: 6 + Math.random() * 2, dur: 2.75 + Math.random() * 1.5, off: 'virya' });
                if (Math.random() > 0.1) slots.push({ h: 12 + Math.random() * 2, dur: 3.0 + Math.random() * 1.0, off: 'messer' });
                if (Math.random() > 0.2) slots.push({ h: 18 + Math.random() * 1, dur: 2.75 + Math.random() * 2.0, off: day % 2 === 0 ? 'virya' : 'messer' });
                if (Math.random() > 0.85) slots.push({ h: 23, dur: 4.0, off: 'virya' });
            }

            slots.forEach(slot => {
                let type = slot.forcedType || 'NOMINAL';
                const s = off0 + slot.h, e = s + slot.dur;
                addEvent(s, e, slot.off, type);
            });
        }

        function addEvent(s, e, off, type) {
            const id = `BAY${bayId}-${Math.floor(s)}`;
            planEvents.push({ s, e, off, val: 0.8, id }); // Scale to MW
            if (s >= DEMO_NOW_TIME) return; // future — no actual

            let actS = s + 0.1, actE = e - 0.1, actType = type, missing = false;

            if (type === 'NOSHOW') { missing = true; }
            else if (type === 'ESD') { actE = s + 1.0; }
            else if (type === 'ACTIVE') { actType = 'ACTIVE'; } // Forced active
            else {
                if (Math.random() > 0.98) { actType = 'ESD'; actE = s + 1.0; }
                else if (Math.random() > 0.98) { missing = true; actType = 'NOSHOW'; }
                if (!missing && actType !== 'ESD' && s <= DEMO_NOW_TIME && e >= DEMO_NOW_TIME) actType = 'ACTIVE';
            }

            if (missing) {
                actualBlocks.push({ s, e, off, id, missing: true });
                sessions[id] = {
                    id: 'NO_SHOW', offtaker: off, startTime: fmtTime(s), plate: null,
                    status: 'NO_SHOW', actualVol: 0,
                    logs: generateCompleteLogs(bayId, s, 1.0, off, 'NOSHOW')
                };
            } else {
                const plate = generatePlate();
                actualBlocks.push({ s: actS, e: actE, off, id, plate, error: actType === 'ESD', isActive: actType === 'ACTIVE' });

                let actDur = actE - actS;
                if (actDur <= 0.1) actDur = 1.0;

                sessions[id] = {
                    id, offtaker: off, plate, startTime: fmtTime(actS),
                    status: actType === 'ESD' ? 'FAILURE' : (actType === 'ACTIVE' ? 'IN_PROGRESS' : 'SUCCESS'),
                    actualVol: actType === 'ESD' ? 200 : 800,
                    logs: generateCompleteLogs(bayId, actS, actDur, off, actType)
                };
            }
        }

        return { planEvents, actualBlocks, sessions };
    }

    // --- 4. Gas Injection Simulation (Baseload) ---
    function generateGasInjection() {
        // Simple baseload with fluctuations
        // Target: 10-14 MW base + noise
        const points = [];
        const plan = [];
        for (let t = 0; t <= HOURS_IN_WINDOW; t += 0.5) {
            // Plan: simpler step function
            let pVal = 12;
            if (t > 30 && t < 50) pVal = 14;
            if (t > 80 && t < 100) pVal = 10;
            plan.push({ h: t, v: pVal });

            // Actual: noisy around plan
            // Add some "unplanned" drop or spike
            let aVal = pVal + (Math.random() * 0.4 - 0.2);
            if (t > 40 && t < 42) aVal -= 3; // unexpected drop
            if (t <= DEMO_NOW_TIME) points.push({ h: t, v: aVal });
        }
        return { plan, actual: points };
    }

    function generateAfrrData() {
        const capacity = [];
        const activation = [];

        for (let t = 0; t <= HOURS_IN_WINDOW; t += 4) {
            const hasCap = Math.random() > 0.3;
            const capVal = hasCap ? 5 : 0;
            for (let h = 0; h < 4; h++) {
                const time = t + h;
                if (time > HOURS_IN_WINDOW) break;
                capacity.push({ t: time, v: capVal });
                if (time <= DEMO_NOW_TIME && hasCap) {
                    activation.push({ t: time, v: capVal * (0.1 + Math.random() * 0.8) });
                } else {
                    activation.push({ t: time, v: 0 });
                }
            }
        }
        return { capacity, activation };
    }

    // --- 5. Main Generation ---
    function generateAllData() {
        const bays = {};
        for (let b = 1; b <= 4; b++) {
            bays[b] = generateWeeklySchedule(b);
        }

        const gas = generateGasInjection();

        const GLOBAL_SESSIONS = {};
        Object.values(bays).forEach(b => Object.assign(GLOBAL_SESSIONS, b.sessions));

        return {
            bays,
            gas,
            sessions: GLOBAL_SESSIONS,
            afrr: generateAfrrData()
        };
    }

    global.MonitoringData = {
        generate: generateAllData,
        helpers: { fmtTime, generatePlanCurve, generateActualPoints },
        CONSTANTS: {
            DEMO_NOW_TIME,
            HOURS_IN_WINDOW,
            DAYS,
            VIRYA_COLOR,
            MESSER_COLOR,
            GAS_COLOR,
            OP_MODES
        }
    };
})(window);
