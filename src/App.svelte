<script>
    import { onMount } from "svelte";
    import Options from "./Options.svelte";
    import TimerDisplay from "./components/TimerDisplay.svelte";
    import TimerControls from "./components/TimerControls.svelte";
    import { THEME_PALETTES, normalizeThemeKey } from "./themes.js";
    import "./button.css";

    const api = window.cactus;

    let settings = null;
    let state = null;
    let computed = null;
    let hasEnded = false;
    let showOptions = false;
    let editingSettings = null;

    function applyIncoming(payload) {
        settings = payload.settings;
        state = payload.state;
        computed = payload.computed;
    }

    onMount(async () => {
        const initial = await api.getState();
        applyIncoming(initial);
        const unsub = api.onState(({ type, payload }) => {
            applyIncoming(payload);
            if (type === "timer-ended") {
                hasEnded = true;
            }
        });
        return () => unsub && unsub();
    });

    function openOptions() {
        editingSettings = JSON.parse(JSON.stringify(settings));
        showOptions = true;
    }

    async function updateWorkLength(event) {
        const input = event.currentTarget;
        const workMinutes = Math.max(1, input.valueAsNumber || 1);
        input.value = workMinutes;
        try {
            await api.saveSettings({ durations: { workMinutes } });
        } catch (error) {
            input.value = settings.durations.workMinutes;
            console.error("Could not save Pomodoro length:", error);
        }
    }

    function togglePlayPause() {
        const running = !!state?.timer?.running;
        const remaining = state?.timer?.remainingSeconds || 0;
        if (running) {
            api.pause();
        } else if (remaining > 0) {
            api.resume();
        } else {
            // No timer yet; start based on current selection (default to work when unknown)
            if (state?.timer?.isBreak) api.startBreak();
            else api.startWork();
        }
        hasEnded = false;
    }

    function computeTheme(settings) {
        const themeName = normalizeThemeKey(settings?.theme);
        const theme = THEME_PALETTES[themeName];

        return {
            ...theme,
            gray: theme.muted,
        };
    }

    $: crayon = computeTheme(showOptions ? editingSettings : settings);
</script>

<svelte:window
    on:keydown={(e) => {
        const target = e.target;
        const tag = (target?.tagName || "").toLowerCase();
        const isEditable =
            tag === "input" ||
            tag === "textarea" ||
            tag === "select" ||
            target?.isContentEditable;
        // Block browser zoom shortcuts globally
        if (
            (e.metaKey || e.ctrlKey) &&
            ["+", "=", "-", "_", "0"].includes(e.key)
        ) {
            e.preventDefault();
            return;
        }
        if (showOptions && e.key === "Escape") {
            e.preventDefault();
            // Commit any duration edit before removing the focused input.
            document.activeElement?.blur();
            showOptions = false;
            return;
        }
        if (isEditable || showOptions || e.altKey) return;
        if (e.key && e.key.toLowerCase() === "o" && !e.repeat) openOptions();
    }}
/>

<div
    class="root"
    style="--bg:{crayon.bg}; --card:{crayon.card}; --surface:{crayon.surface}; --stroke:{crayon.stroke}; --ink:{crayon.ink}; --muted:{crayon.muted}; --accent:{crayon.accent}; --gray:{crayon.gray}"
>
    {#if settings && state}
        <div class="main-content">
            <TimerDisplay {state} {crayon} />
            <TimerControls {state} {api} bind:hasEnded />
            <label class="work-length" for="work-length">
                Pomodoro length
                <input
                    id="work-length"
                    type="number"
                    min="1"
                    value={settings.durations.workMinutes}
                    on:change={updateWorkLength}
                    on:keydown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                    }}
                />
                min
            </label>
            <div class="bottom-controls">
                <button
                    type="button"
                    class="link"
                    on:click={togglePlayPause}
                >
                    {#if state.timer?.running}
                        Pause Timer
                    {:else if state.timer?.remainingSeconds === 0}
                        Start Timer
                    {:else}
                        Resume Timer
                    {/if}
                </button>
                <button
                    type="button"
                    class="link"
                    on:click={openOptions}
                    title="Options (o)"
                >
                    Options
                </button>
            </div>
        </div>
    {/if}

    {#if showOptions}
        <Options
            {editingSettings}
            {api}
            on:close={() => (showOptions = false)}
        />
    {/if}
</div>

<style>
    :global(body) {
        margin: 0;
        background: transparent;
    }

    .root {
        width: 310px;
        height: 384px;
        padding: 14px;
        background: var(--bg);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2);
        font-family:
            ui-rounded,
            system-ui,
            -apple-system,
            Segoe UI,
            Roboto,
            Cantarell,
            Noto Sans,
            sans-serif;
        color: var(--ink);
        display: flex;
        flex-direction: column;
    }
    .main-content {
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
    }

    .bottom-controls {
        display: flex;
        justify-content: center;
        align-items: center;
    }

    .work-length {
        display: flex;
        align-items: center;
        gap: 7px;
        color: var(--muted);
        font-size: 13px;
    }

    .work-length input {
        width: 68px;
        box-sizing: border-box;
        padding: 5px 6px;
        border: 2px solid var(--stroke);
        border-radius: 8px;
        background: var(--surface);
        color: var(--ink);
        font: inherit;
    }

    .work-length input:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
    }

    .link {
        min-height: 44px;
        padding: 10px 12px;
        border: 0;
        background: transparent;
        color: var(--accent);
        text-decoration: underline;
        cursor: pointer;
        font: inherit;
        font-size: 15px;
        user-select: none;
    }

    .link:hover {
        opacity: 0.8;
    }

    .link:focus {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
    }
</style>
