/**
 * Swarm Robotics Animation
 * A canvas-based swarm simulation that treats the mouse cursor as a person.
 *
 * - No cursor on the page: robots wander and lightly avoid each other.
 * - Cursor on the page: the cursor is a "person". Robots flock at a comfortable
 *   social distance around them instead of crowding in, predict where the
 *   person is heading (drawn as a faint cone that widens with uncertainty),
 *   and step aside out of that predicted path.
 * - Person standing still: the ring of robots gently breathes.
 *
 * On the home page, the robots also act out the questions listed there (see the
 * "robot-questions" block in _pages/about.md). Hovering over, focusing or tapping
 * a question starts its scene in the free space next to the list:
 * - predict:   someone walks by; every robot that looks at them sharpens the predicted path.
 * - teammates: robots ping each other and link up with their neighbors.
 * - map:       each robot starts with its own idea of north, then they agree on one shared map.
 * While nobody is using the mouse, the scenes play in turn.
 */

(function() {
    'use strict';

    // The questions the robots can act out, and the free space they use as a stage (home page only)
    const questions = Array.from(document.querySelectorAll('.robot-question'));
    const stageBox = document.querySelector('.robot-stage');
    const hasScenes = questions.length > 0 && stageBox !== null;
    const reducedMotion = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // On mobile devices there is no mouse to follow, so the roaming swarm is off.
    // On the home page, a small team still acts out the questions, right below them.
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
        || (window.matchMedia && window.matchMedia('(max-width: 768px)').matches)
        || ('ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches);

    const stageOnly = isMobile && hasScenes && !reducedMotion;
    if (isMobile && !stageOnly) return;

    const canvas = stageOnly ? addStageCanvas() : document.getElementById('swarm-canvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });

    // Second layer, without trails, for what the scenes draw: links, grid, paths
    const sketch = hasScenes ? addStageCanvas() : null;
    const sketchCtx = sketch ? sketch.getContext('2d', { alpha: true }) : null;

    function addStageCanvas() {
        const stageCanvas = document.createElement('canvas');
        stageCanvas.setAttribute('aria-hidden', 'true');
        stageCanvas.style.position = 'absolute'; // takes no room on the page; sized in updateStage()
        stageCanvas.style.pointerEvents = 'none';
        stageBox.appendChild(stageCanvas);
        return stageCanvas;
    }

    let mouse = { x: null, y: null };
    let lastMouse = { x: null, y: null };
    let mouseStillTime = 0;
    let mouseOnScreen = false;
    const robots = [];
    const NUM_ROBOTS = stageOnly ? 14 : 50;
    const ROBOT_OPACITY = 0.1;

    // Pulsation settings (when the person stands still, the ring breathes)
    let pulsePhase = 0;
    const PULSE_SPEED = 0.02;
    const STILL_TIME_THRESHOLD = 60;

    // --- Human-aware behavior: the cursor is treated as a person ---
    const PERSONAL_RADIUS = 70;        // robots get pushed out if closer than this
    const COMFORT_RADIUS = 140;        // preferred distance from the person
    const RING_PULL = 0.08;            // max pull toward the comfort ring
    const RING_SPRING = 0.002;         // how firmly robots settle onto the ring
    const PERSONAL_PUSH = 0.5;         // extra push-out inside personal space
    const PERSON_MODE_DAMPING = 0.02;  // light friction so robots settle instead of orbiting
    const PULSE_RING_AMPLITUDE = 45;   // how much the ring breathes when the person is still
    const SETTLED_TOLERANCE = 60;      // ring counts as formed if avg distance is within this

    // --- Intent prediction ---
    const VELOCITY_SMOOTHING = 0.2;    // smoothing of the cursor velocity estimate
    const TURN_SMOOTHING = 0.1;        // smoothing of the turn-rate estimate
    const PREDICTION_FRAMES = 40;      // look-ahead horizon (~0.67 s at 60 fps)
    const MIN_CONE_LENGTH = 60;
    const MAX_CONE_LENGTH = 320;
    const BASE_CONE_HALF_ANGLE = 0.2;  // ~11 degrees when moving steadily in a straight line
    const MAX_CONE_HALF_ANGLE = 0.6;   // ~34 degrees when turning a lot
    const TURN_UNCERTAINTY_GAIN = 4;   // widens the cone as the heading changes
    const PATH_HALF_WIDTH = 25;        // width of the predicted path at the person
    const CONE_MIN_SPEED = 0.8;        // px/frame: slower than this, no confident prediction
    const CONE_FULL_SPEED = 3;         // px/frame: faster than this, fully confident
    const CONE_OPACITY = 0.06;

    // --- Yielding: robots inside the predicted path step aside ---
    const YIELD_STRENGTH = 0.35;
    const YIELD_SPEED_BOOST = 1.5;     // robots may move a bit faster to get out of the way

    // --- Scenes: the questions on the home page, acted out ---
    const SCENE_TEAM = stageOnly       // how many robots take part; the others fade into the background
        ? { predict: 14, teammates: 14, map: 8 }
        : { predict: 26, teammates: 26, map: 12 };
    const STORY = [                    // what plays while nobody is using the mouse: [scene, seconds]
        [null, 1.2],
        ['predict', 5.2],
        ['teammates', 4.6],
        ['map', 6],
        [null, 2],
    ];
    const STORY_LENGTH = STORY.reduce((total, part) => total + part[1], 0);
    const SCENE_FADE = 0.09;           // how quickly a scene fades in and out
    const ON_STAGE_PRESENCE = 1.4;     // robots on stage stand out a little more...
    const OFF_STAGE_PRESENCE = 0.4;    // ...and the others a lot less
    const STAGE_MARGIN_X = 30;         // the drawings may reach this far past the stage...
    const STAGE_MARGIN_X_SMALL = 14;   // ...but narrow windows have no room left on the sides
    const STAGE_MARGIN_Y = 44;
    const WALKER_PACE = 0.0125;        // how fast the simulated person strolls around the stage
    const WALKER_REACH_X = 0.8;        // size of their walk, relative to the stage
    const WALKER_REACH_Y = 0.55;
    const WALKER_SPACE = 40;           // robots on stage keep at least this far from them
    const VIEW_INTERVAL = 0.55;        // predict: seconds until one more robot has spotted the person
    const MAX_VIEWS = 4;
    const PREDICTION_LENGTH = 110;
    const PREDICTION_WIDE = 0.8;       // predict: half-angle with no views yet...
    const PREDICTION_SHARP = 0.2;      // ...and once the robots agree
    const LINK_RANGE = 88;             // teammates: neighbors closer than this are linked
    const PING_RANGE = 68;
    const GRID_SIZE = 26;              // map: spacing of the shared grid
    const AXIS_LENGTH = 15;            // map: length of each robot's own axes

    // Delta time for consistent speed across displays
    let lastTime = performance.now();
    const TARGET_FPS = 60;
    const TARGET_FRAME_TIME = 1000 / TARGET_FPS;
    const MAX_DELTA_MULTIPLIER = 3; // avoid huge jumps after tab switches / hiccups

    // Performance: cap the number of pixels the canvas actually renders.
    // The full-screen trail fade each frame costs O(pixels), so on large
    // monitors we render at a lower internal resolution and let CSS scale it up.
    // The robots are faint (10% opacity), so the softness is not noticeable.
    const MAX_RENDER_PIXELS = 1280 * 960;

    // Trails: each frame, erase a fraction of what was drawn before. Fading to
    // transparent (rather than painting the background color on top) lets old
    // strokes vanish completely instead of leaving faint ghosts behind.
    const TRAIL_FADE = 'rgba(0, 0, 0, 0.3)';

    // Logical (CSS pixel) size of the simulation area
    let width = window.innerWidth;
    let height = window.innerHeight;

    // Precomputed squared distances for neighbor checks
    const SEP_DIST_SQ = 30 * 30;
    const ALIGN_DIST_SQ = 60 * 60;
    const COH_DIST_SQ = 80 * 80;
    const WANDER_SEP_DIST_SQ = 25 * 25;

    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

    // Cone color follows the site's theme color (recomputed when the theme changes)
    let coneRGB = '70, 130, 220';
    let inkRGB = '44, 62, 80';         // neutral lines in the scenes
    let sceneLightness = 50;           // links and paths are drawn lighter on the dark theme

    function updateThemeColors() {
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        inkRGB = isDark ? '225, 232, 240' : '44, 62, 80';
        sceneLightness = isDark ? 66 : 50;

        const raw = getComputedStyle(document.documentElement)
            .getPropertyValue('--global-theme-color').trim();
        let m = raw.match(/^#([0-9a-f]{6})$/i);
        if (m) {
            const n = parseInt(m[1], 16);
            coneRGB = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
            return;
        }
        m = raw.match(/^#([0-9a-f]{3})$/i);
        if (m) {
            const h = m[1];
            coneRGB = `${parseInt(h[0] + h[0], 16)}, ${parseInt(h[1] + h[1], 16)}, ${parseInt(h[2] + h[2], 16)}`;
            return;
        }
        m = raw.match(/[\d.]+/g);
        if (m && m.length >= 3) coneRGB = `${m[0]}, ${m[1]}, ${m[2]}`;
    }

    // Resize canvas to window, capping the internal render resolution
    function resizeCanvas() {
        width = window.innerWidth;
        height = window.innerHeight;
        if (stageOnly) return; // sized together with the stage instead, see updateStage()
        const scale = Math.min(1, Math.sqrt(MAX_RENDER_PIXELS / (width * height)));
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        // Draw in logical coordinates; the transform maps them to the smaller backing store
        ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resizeCanvas, 100);
    });
    resizeCanvas();

    // Track mouse position
    window.addEventListener('mousemove', (e) => {
        if (stageOnly) return; // taps also send mouse events
        mouse.x = e.clientX;
        mouse.y = e.clientY;
        mouseOnScreen = true;
        if (scenes.pinned && !scenes.hovered) pinScene(null); // the mouse moved on, so the robots do too
    });

    // Detect mouse leaving the screen
    document.addEventListener('mouseleave', () => {
        mouseOnScreen = false;
        mouse.x = null;
        mouse.y = null;
    });

    // Detect mouse entering the screen
    document.addEventListener('mouseenter', () => {
        mouseOnScreen = true;
    });

    // ---------------------------------------------------------------
    // Person model: position, smoothed velocity, and predicted path
    // ---------------------------------------------------------------
    const person = {
        tracking: false,
        x: 0, y: 0,
        vx: 0, vy: 0, speed: 0,
        hx: 1, hy: 0,          // unit heading
        heading: 0,
        headingValid: false,
        turnRate: 0,           // smoothed |change in heading| per frame
        confidence: 0,         // 0..1, how much we trust the predicted path
        coneLength: MIN_CONE_LENGTH,
        coneHalfAngle: BASE_CONE_HALF_ANGLE,
    };

    function updatePerson(deltaMultiplier) {
        if (!mouseOnScreen || mouse.x === null || mouse.y === null) {
            person.tracking = false;
            person.confidence = 0;
            person.speed = 0;
            return;
        }

        if (!person.tracking) {
            person.tracking = true;
            person.x = mouse.x;
            person.y = mouse.y;
            person.vx = person.vy = person.speed = 0;
            person.turnRate = 0;
            person.headingValid = false;
        }

        // Velocity estimate from the cursor's motion, smoothed to remove jitter
        const dt = Math.max(deltaMultiplier, 0.001);
        const k = Math.min(1, VELOCITY_SMOOTHING * deltaMultiplier);
        person.vx += ((mouse.x - person.x) / dt - person.vx) * k;
        person.vy += ((mouse.y - person.y) / dt - person.vy) * k;
        person.x = mouse.x;
        person.y = mouse.y;
        person.speed = Math.sqrt(person.vx * person.vx + person.vy * person.vy);

        // Heading and how quickly it is changing (turning = less predictable)
        if (person.speed > 0.3) {
            const heading = Math.atan2(person.vy, person.vx);
            if (person.headingValid) {
                let turn = heading - person.heading;
                turn = Math.atan2(Math.sin(turn), Math.cos(turn));
                const kt = Math.min(1, TURN_SMOOTHING * deltaMultiplier);
                person.turnRate += (Math.abs(turn) / dt - person.turnRate) * kt;
            }
            person.heading = heading;
            person.headingValid = true;
            person.hx = person.vx / person.speed;
            person.hy = person.vy / person.speed;
        } else {
            person.headingValid = false;
        }

        // Confidence grows with speed: a barely-moving cursor says little about intent
        const targetConfidence = clamp((person.speed - CONE_MIN_SPEED) / (CONE_FULL_SPEED - CONE_MIN_SPEED), 0, 1);
        person.confidence += (targetConfidence - person.confidence) * Math.min(1, 0.15 * deltaMultiplier);

        // Predicted path: longer when faster, wider when turning
        person.coneLength = clamp(person.speed * PREDICTION_FRAMES, MIN_CONE_LENGTH, MAX_CONE_LENGTH);
        person.coneHalfAngle = clamp(
            BASE_CONE_HALF_ANGLE + person.turnRate * TURN_UNCERTAINTY_GAIN,
            BASE_CONE_HALF_ANGLE, MAX_CONE_HALF_ANGLE
        );
    }

    // Has the swarm formed its ring around the person?
    function isRingFormed() {
        if (!person.tracking) return false;

        let totalDist = 0;
        for (let i = 0; i < robots.length; i++) {
            const dx = robots[i].x - person.x;
            const dy = robots[i].y - person.y;
            totalDist += Math.sqrt(dx * dx + dy * dy);
        }
        const avgDist = totalDist / robots.length;
        return avgDist < COMFORT_RADIUS + SETTLED_TOLERANCE;
    }

    // Check if mouse is still
    function checkMouseStill(deltaMultiplier) {
        if (mouse.x === lastMouse.x && mouse.y === lastMouse.y) {
            mouseStillTime += deltaMultiplier;
        } else {
            mouseStillTime = 0;
        }
        lastMouse.x = mouse.x;
        lastMouse.y = mouse.y;
        return mouseStillTime > STILL_TIME_THRESHOLD;
    }

    // ---------------------------------------------------------------
    // Scenes: which question is being acted out, and where
    // ---------------------------------------------------------------
    const scenes = {
        active: null,          // scene being played, or null
        hovered: null,         // question under the mouse or keyboard focus
        pinned: null,          // question that was clicked or tapped
        storyTime: 0,
        frame: 0,
        blend: { predict: 0, teammates: 0, map: 0 },   // 0..1, fades each scene in and out
        clock: { predict: 0, teammates: 0, map: 0 },   // seconds since each scene last started
        pings: [],
    };

    // The stage in screen coordinates: its box, the ellipse the robots stay in, and the
    // frame of its canvases, which reaches a little further so that nothing is cut off
    const stage = {
        left: 0, top: 0, width: 0, height: 0,
        x: 0, y: 0, rx: 1, ry: 1,
        frame: { left: 0, top: 0, width: 0, height: 0 },
        scale: 1,
    };

    // The simulated person who strolls around the stage
    const walker = { phase: 0, x: 0, y: 0, hx: 1, hy: 0, trail: [] };

    const easeInOut = (v) => {
        const t = clamp(v, 0, 1);
        return t * t * (3 - 2 * t);
    };

    // Follow the stage when the page scrolls or the layout changes
    function updateStage() {
        const box = stageBox.getBoundingClientRect();
        const dx = box.left - stage.left;
        const dy = box.top - stage.top;
        if (stage.width > 0 && (dx !== 0 || dy !== 0)) {
            for (const robot of robots) {
                if (stageOnly || robot.onStage()) {
                    robot.x += dx;
                    robot.y += dy;
                }
                robot.trail.forEach((p) => { p.x += dx; p.y += dy; });
            }
            walker.x += dx;
            walker.y += dy;
            walker.trail.forEach((p) => { p.x += dx; p.y += dy; });
        }

        // Size the canvases here rather than in the stylesheet, and always from the stage box,
        // never from their own size: that way they can't grow out of control
        const marginX = window.innerWidth >= 1000 ? STAGE_MARGIN_X : STAGE_MARGIN_X_SMALL;
        const frame = {
            left: box.left - marginX,
            top: box.top - STAGE_MARGIN_Y,
            width: box.width + 2 * marginX,
            height: box.height + 2 * STAGE_MARGIN_Y,
        };
        const scale = Math.min(2, window.devicePixelRatio || 1);
        if (frame.width !== stage.frame.width || frame.height !== stage.frame.height || scale !== stage.scale) {
            (stageOnly ? [canvas, sketch] : [sketch]).forEach((layer) => {
                layer.width = Math.round(frame.width * scale);
                layer.height = Math.round(frame.height * scale);
                layer.style.left = `${-marginX}px`;
                layer.style.top = `${-STAGE_MARGIN_Y}px`;
                layer.style.width = `${frame.width}px`;
                layer.style.height = `${frame.height}px`;
            });
        }

        stage.left = box.left;
        stage.top = box.top;
        stage.width = box.width;
        stage.height = box.height;
        stage.x = box.left + box.width / 2;
        stage.y = box.top + box.height / 2;
        stage.rx = Math.max(1, box.width / 2 - 16);
        stage.ry = Math.max(1, box.height / 2 - 14);
        stage.frame = frame;
        stage.scale = scale;
    }

    // Make a canvas on the stage use screen coordinates, like everything else here
    function useScreenCoordinates(context) {
        const { scale, frame } = stage;
        context.setTransform(scale, 0, 0, scale, -frame.left * scale, -frame.top * scale);
    }

    // How much of the stage is on screen, 0..1
    function stageVisibility() {
        const visible = Math.min(height, stage.top + stage.height) - Math.max(0, stage.top);
        return stage.height > 0 ? clamp(visible / stage.height, 0, 1) : 0;
    }

    function wantedScene(seconds) {
        const picked = scenes.hovered || scenes.pinned;
        const cursorOnPage = mouseOnScreen && mouse.x !== null;
        if (picked || cursorOnPage || reducedMotion || stageVisibility() < 0.6) {
            scenes.storyTime = 0;
            return picked;
        }

        // Nobody is using the mouse: tell the whole story, one scene after the other
        scenes.storyTime = (scenes.storyTime + seconds) % STORY_LENGTH;
        let time = scenes.storyTime;
        for (const [name, duration] of STORY) {
            if (time < duration) return name;
            time -= duration;
        }
        return null;
    }

    function startScene(name) {
        const walkerVisible = Math.max(scenes.blend.predict, scenes.blend.map) > 0.05;
        scenes.active = name;
        questions.forEach((question) => question.classList.toggle('is-active', question.dataset.scene === name));
        if (!name) return;

        scenes.clock[name] = 0;
        if (name === 'teammates') scenes.pings.length = 0;
        if (name !== 'teammates' && !walkerVisible) placeWalker();
        if (name === 'map') {
            walker.trail = [];
            for (const robot of robots) {
                robot.trail = [];
                robot.north = robot.preferredSide * (1 + Math.random() * 2);
            }
        }
    }

    function updateScenes(deltaMultiplier) {
        const seconds = deltaMultiplier / TARGET_FPS;
        updateStage();

        const next = wantedScene(seconds);
        if (next !== scenes.active) startScene(next);

        scenes.frame++;
        for (const name of Object.keys(scenes.blend)) {
            const target = name === scenes.active ? 1 : 0;
            scenes.blend[name] += (target - scenes.blend[name]) * Math.min(1, SCENE_FADE * deltaMultiplier);
            scenes.clock[name] += seconds;
        }

        if (Math.max(scenes.blend.predict, scenes.blend.map) > 0.01) updateWalker(deltaMultiplier);

        // teammates: every now and then a robot sends out a ping
        if (scenes.active === 'teammates' && scenes.frame % 11 === 0) {
            const sender = robots[Math.floor(Math.random() * SCENE_TEAM.teammates)];
            scenes.pings.push({ sender, radius: sender.radius });
        }
        scenes.pings.forEach((ping) => { ping.radius += 0.95 * deltaMultiplier; });
        scenes.pings = scenes.pings.filter((ping) => ping.radius < PING_RANGE);

        // map: remember where everyone has been
        if (scenes.active === 'map' && scenes.frame % 5 === 0) {
            for (const robot of robots) {
                if (!robot.onStage()) continue;
                if (robot.trail.length === 0 && !isOnGrid(robot)) continue; // still on its way
                robot.trail.push({ x: robot.x, y: robot.y });
                if (robot.trail.length > 46) robot.trail.shift();
            }
            walker.trail.push({ x: walker.x, y: walker.y });
            if (walker.trail.length > 52) walker.trail.shift();
        }
    }

    const isOnGrid = (p) => Math.abs(p.x - stage.x) < stage.rx && Math.abs(p.y - stage.y) < stage.ry;

    // The walker follows a loose figure eight that fits the stage
    function walkerTarget() {
        return {
            x: stage.x + stage.rx * WALKER_REACH_X * Math.sin(walker.phase),
            y: stage.y + stage.ry * WALKER_REACH_Y * Math.sin(2 * walker.phase + 0.6),
        };
    }

    function placeWalker() {
        const target = walkerTarget();
        walker.x = target.x;
        walker.y = target.y;
    }

    function updateWalker(deltaMultiplier) {
        walker.phase += WALKER_PACE * deltaMultiplier;
        const target = walkerTarget();
        const dx = target.x - walker.x;
        const dy = target.y - walker.y;
        const dist = Math.hypot(dx, dy);
        if (dist === 0) return;

        const step = Math.min(dist, 4 * deltaMultiplier);
        walker.x += (dx / dist) * step;
        walker.y += (dy / dist) * step;

        const k = Math.min(1, 0.12 * deltaMultiplier);
        walker.hx += (dx / dist - walker.hx) * k;
        walker.hy += (dy / dist - walker.hy) * k;
        const norm = Math.hypot(walker.hx, walker.hy) || 1;
        walker.hx /= norm;
        walker.hy /= norm;
    }

    // predict: the path starts out vague and gets sharper with every robot that joins in
    const viewCount = () => clamp(Math.floor((scenes.clock.predict - 0.2) / VIEW_INTERVAL), 0, MAX_VIEWS);
    const predictionHalfAngle = () => PREDICTION_WIDE
        - (PREDICTION_WIDE - PREDICTION_SHARP) * easeInOut((scenes.clock.predict - 0.4) / (MAX_VIEWS * VIEW_INTERVAL + 0.2));

    // Keep one scene playing until it is clicked or tapped again
    function pinScene(name) {
        scenes.pinned = name;
        questions.forEach((question) => {
            question.querySelector('button').setAttribute('aria-pressed', String(question.dataset.scene === name));
        });
    }

    function bindQuestions() {
        questions.forEach((question) => {
            const name = question.dataset.scene;
            const button = question.querySelector('button');
            const leave = () => {
                if (scenes.hovered === name) scenes.hovered = null;
            };

            question.addEventListener('pointerenter', (e) => {
                if (e.pointerType !== 'touch') scenes.hovered = name;
            });
            question.addEventListener('pointerleave', leave);
            button.addEventListener('focus', () => {
                if (button.matches(':focus-visible')) scenes.hovered = name;
            });
            button.addEventListener('blur', leave);
            button.addEventListener('click', () => pinScene(scenes.pinned === name ? null : name));
        });

        const block = stageBox.closest('.robot-questions');
        block.classList.add('is-live');
        block.classList.toggle('is-stage-only', stageOnly);
    }

    // Robot class
    class Robot {
        constructor(index) {
            this.index = index;
            this.x = Math.random() * width;
            this.y = Math.random() * height;
            this.vx = (Math.random() - 0.5) * 2;
            this.vy = (Math.random() - 0.5) * 2;
            this.radius = 12;
            this.maxSpeed = 4;
            this.baseColor = 200 + Math.random() * 40;
            this.wanderAngle = Math.random() * Math.PI * 2;
            this.preferredSide = Math.random() < 0.5 ? -1 : 1; // tie-breaker when dead-center in the path
            this.yielding = 0;
            this.presence = 1;   // how visible it is, relative to ROBOT_OPACITY
            this.north = 0;      // map scene: how far off its idea of north is, in radians
            this.trail = [];     // map scene: where it has been
            if (stageOnly) {
                this.x = stage.x + (Math.random() - 0.5) * stage.rx;
                this.y = stage.y + (Math.random() - 0.5) * stage.ry;
            }
        }

        // Is this robot part of the scene being played?
        onStage() {
            if (scenes.active) return this.index < SCENE_TEAM[scenes.active];
            return stageOnly;
        }

        // Movement while a scene is playing: the team gathers on the stage, the others drift aside
        perform(robots, deltaMultiplier = 1) {
            const scene = scenes.active;
            const onStage = this.onStage();
            const gliding = onStage && scene === 'map';
            let maxSpeed = gliding ? 0.95 : onStage ? 1.1 : 0.8;
            this.yielding = 0;

            this.wanderAngle += (Math.random() - 0.5) * (gliding ? 0.09 : 0.3);
            let ax = Math.cos(this.wanderAngle) * 0.03;
            let ay = Math.sin(this.wanderAngle) * 0.03;

            // Spread out among the robots of the same group
            const spacing = scene === 'teammates' ? 54 : 41;
            for (let i = 0; i < robots.length; i++) {
                const other = robots[i];
                if (other === this || other.onStage() !== onStage) continue;
                const dx = this.x - other.x;
                const dy = this.y - other.y;
                const dist = Math.hypot(dx, dy);
                if (dist < spacing && dist > 0) {
                    const push = 0.22 * (1 - dist / spacing);
                    ax += (dx / dist) * push;
                    ay += (dy / dist) * push;
                }
            }

            // Where am I relative to the stage? 1 is its edge
            const sx = this.x - stage.x;
            const sy = this.y - stage.y;
            const fromCenter = Math.hypot(sx, sy) || 1;
            const edge = Math.hypot(sx / stage.rx, sy / stage.ry);

            if (onStage && edge > 1) {
                const pull = Math.min(0.5, 0.1 * edge);
                ax -= (sx / fromCenter) * pull;
                ay -= (sy / fromCenter) * pull;
                if (gliding) this.wanderAngle = Math.atan2(-sy, -sx) + this.preferredSide * 0.7;
                if (edge > 1.3) maxSpeed = 8; // still on the way: hurry up
            } else if (!onStage && edge < 1.3) {
                ax += (sx / fromCenter) * 0.1;
                ay += (sy / fromCenter) * 0.1;
                maxSpeed = 2;
            }

            // Give the person some space, and step out of the predicted path
            if (onStage && (scene === 'predict' || scene === 'map')) {
                const dx = this.x - walker.x;
                const dy = this.y - walker.y;
                const dist = Math.hypot(dx, dy) || 1;
                if (dist < WALKER_SPACE) {
                    const push = 0.9 * (1 - dist / WALKER_SPACE);
                    ax += (dx / dist) * push;
                    ay += (dy / dist) * push;
                }

                const along = dx * walker.hx + dy * walker.hy;
                const lateral = -dx * walker.hy + dy * walker.hx;
                const halfWidth = this.radius + 5 + Math.max(0, along) * Math.tan(predictionHalfAngle());
                if (scene === 'predict' && along > -8 && along < PREDICTION_LENGTH && Math.abs(lateral) < halfWidth) {
                    const side = Math.abs(lateral) > 1 ? Math.sign(lateral) : this.preferredSide;
                    ax += -walker.hy * side * YIELD_STRENGTH;
                    ay += walker.hx * side * YIELD_STRENGTH;
                    maxSpeed += 1;
                }
            }

            const damping = 1 - 0.03 * deltaMultiplier;
            this.vx = (this.vx + ax * deltaMultiplier) * damping;
            this.vy = (this.vy + ay * deltaMultiplier) * damping;

            // Slow down gently rather than at once
            const speed = Math.hypot(this.vx, this.vy);
            if (speed > maxSpeed) {
                const brake = Math.max(maxSpeed / speed, 0.9);
                this.vx *= brake;
                this.vy *= brake;
            }

            this.x += this.vx * deltaMultiplier;
            this.y += this.vy * deltaMultiplier;

            // The stage may reach below the fold, but the others stay on screen
            if (!onStage) {
                this.x = clamp(this.x, this.radius, width - this.radius);
                this.y = clamp(this.y, this.radius, height - this.radius);
            }
        }

        update(robots, pulseForce, deltaMultiplier = 1) {
            const padding = this.radius;
            const bounce = 0.8;
            this.yielding = 0;

            if (person.tracking) {
                // === PERSON MODE (cursor on screen) ===

                // Flocking with neighbors
                let sepX = 0, sepY = 0, sepCount = 0;
                let alignX = 0, alignY = 0, alignCount = 0;
                let cohX = 0, cohY = 0, cohCount = 0;

                for (let i = 0; i < robots.length; i++) {
                    const other = robots[i];
                    if (other === this) continue;
                    const dx = other.x - this.x;
                    const dy = other.y - this.y;
                    const distSq = dx * dx + dy * dy;
                    if (distSq >= COH_DIST_SQ) continue; // outside every radius

                    if (distSq < SEP_DIST_SQ && distSq > 0) {
                        const dist = Math.sqrt(distSq);
                        sepX -= dx / dist;
                        sepY -= dy / dist;
                        sepCount++;
                    }
                    if (distSq < ALIGN_DIST_SQ) {
                        alignX += other.vx;
                        alignY += other.vy;
                        alignCount++;
                    }
                    cohX += other.x;
                    cohY += other.y;
                    cohCount++;
                }

                if (sepCount > 0) {
                    this.vx += sepX * 0.05;
                    this.vy += sepY * 0.05;
                }
                if (alignCount > 0) {
                    this.vx += (alignX / alignCount - this.vx) * 0.02;
                    this.vy += (alignY / alignCount - this.vy) * 0.02;
                }
                if (cohCount > 0) {
                    const avgX = cohX / cohCount;
                    const avgY = cohY / cohCount;
                    this.vx += (avgX - this.x) * 0.001;
                    this.vy += (avgY - this.y) * 0.001;
                }

                // Social distance: settle on a ring around the person, never inside personal space
                const dx = this.x - person.x;
                const dy = this.y - person.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist > 0) {
                    const ux = dx / dist;
                    const uy = dy / dist;

                    if (dist < PERSONAL_RADIUS) {
                        const intrusion = (PERSONAL_RADIUS - dist) / PERSONAL_RADIUS;
                        const push = RING_PULL + PERSONAL_PUSH * intrusion;
                        this.vx += ux * push;
                        this.vy += uy * push;
                    } else {
                        const ringRadius = COMFORT_RADIUS + pulseForce * PULSE_RING_AMPLITUDE;
                        const pull = clamp((dist - ringRadius) * RING_SPRING, -RING_PULL, RING_PULL);
                        this.vx -= ux * pull;
                        this.vy -= uy * pull;
                    }
                }

                // Yield: if inside the person's predicted path, step aside
                if (person.confidence > 0.01) {
                    const hx = person.hx;
                    const hy = person.hy;
                    const along = dx * hx + dy * hy;           // distance ahead of the person
                    const reach = person.coneLength + this.radius;

                    if (along > -this.radius && along < reach) {
                        const lateral = -dx * hy + dy * hx;   // signed offset from the path's centerline
                        const halfWidth = PATH_HALF_WIDTH + Math.max(0, along) * Math.tan(person.coneHalfAngle) + this.radius;
                        const absLateral = Math.abs(lateral);

                        if (absLateral < halfWidth) {
                            const side = absLateral > 1 ? Math.sign(lateral) : this.preferredSide;
                            const urgency = 1 - Math.max(0, along) / reach;   // closer to the person = more urgent
                            const depth = 1 - absLateral / halfWidth;         // nearer the centerline = more urgent
                            const force = YIELD_STRENGTH * person.confidence * (0.4 + 0.6 * urgency) * (0.5 + 0.5 * depth);
                            this.vx += -hy * side * force;
                            this.vy += hx * side * force;
                            this.yielding = person.confidence;
                        }
                    }
                }

                // Light friction so robots settle on the ring instead of orbiting
                const damping = 1 - PERSON_MODE_DAMPING * deltaMultiplier;
                this.vx *= damping;
                this.vy *= damping;

                // Bounce off walls
                if (this.x <= padding) {
                    this.x = padding;
                    this.vx *= -bounce;
                }
                if (this.x >= width - padding) {
                    this.x = width - padding;
                    this.vx *= -bounce;
                }
                if (this.y <= padding) {
                    this.y = padding;
                    this.vy *= -bounce;
                }
                if (this.y >= height - padding) {
                    this.y = height - padding;
                    this.vy *= -bounce;
                }

            } else {
                // === WANDERING MODE (cursor off screen) ===

                // Random wandering: slowly change direction
                this.wanderAngle += (Math.random() - 0.5) * 0.3;
                this.vx += Math.cos(this.wanderAngle) * 0.02;
                this.vy += Math.sin(this.wanderAngle) * 0.02;

                // Bounce off walls
                if (this.x <= padding) {
                    this.x = padding;
                    this.vx *= -bounce;
                    this.wanderAngle = Math.random() * Math.PI - Math.PI / 2; // Face right
                }
                if (this.x >= width - padding) {
                    this.x = width - padding;
                    this.vx *= -bounce;
                    this.wanderAngle = Math.random() * Math.PI + Math.PI / 2; // Face left
                }
                if (this.y <= padding) {
                    this.y = padding;
                    this.vy *= -bounce;
                    this.wanderAngle = Math.random() * Math.PI; // Face down
                }
                if (this.y >= height - padding) {
                    this.y = height - padding;
                    this.vy *= -bounce;
                    this.wanderAngle = -Math.random() * Math.PI; // Face up
                }

                // Light separation to avoid clustering
                for (let i = 0; i < robots.length; i++) {
                    const other = robots[i];
                    if (other === this) continue;
                    const dx = other.x - this.x;
                    const dy = other.y - this.y;
                    const distSq = dx * dx + dy * dy;

                    if (distSq < WANDER_SEP_DIST_SQ && distSq > 0) {
                        const dist = Math.sqrt(distSq);
                        this.vx -= (dx / dist) * 0.03;
                        this.vy -= (dy / dist) * 0.03;
                    }
                }
            }

            // Max speed: a little faster while pulsing or getting out of someone's way
            const currentMaxSpeed = this.maxSpeed + Math.abs(pulseForce) + this.yielding * YIELD_SPEED_BOOST;

            // Limit speed
            const speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);
            if (speed > currentMaxSpeed) {
                this.vx = (this.vx / speed) * currentMaxSpeed;
                this.vy = (this.vy / speed) * currentMaxSpeed;
            }

            // Minimum speed in wandering mode
            if (!person.tracking && speed < 0.5) {
                this.vx += Math.cos(this.wanderAngle) * 0.1;
                this.vy += Math.sin(this.wanderAngle) * 0.1;
            }

            // Update position (scaled by delta time for consistent speed across displays)
            this.x += this.vx * deltaMultiplier;
            this.y += this.vy * deltaMultiplier;
        }

        // Draws the glow and body. Direction lines are batched separately in animate().
        draw(pulseForce, absPulse) {
            const hue = this.baseColor + pulseForce * 30;
            const lightness = 50 + pulseForce * 10;
            const currentRadius = this.radius + absPulse * 4;
            const opacity = ROBOT_OPACITY * this.presence;

            // Glow effect during pulse
            if (absPulse > 0.3) {
                ctx.beginPath();
                ctx.arc(this.x, this.y, currentRadius * 2, 0, Math.PI * 2);
                ctx.fillStyle = `hsla(${hue}, 70%, 50%, ${opacity * 0.3})`;
                ctx.fill();
            }

            // Robot body
            ctx.beginPath();
            ctx.arc(this.x, this.y, currentRadius, 0, Math.PI * 2);
            ctx.fillStyle = `hsla(${hue}, 70%, ${lightness}%, ${opacity})`;
            ctx.fill();
        }
    }

    // Create robots
    if (hasScenes) updateStage();
    for (let i = 0; i < NUM_ROBOTS; i++) {
        robots.push(new Robot(i));
    }

    const DIRECTION_STROKE = `rgba(44, 62, 80, ${ROBOT_OPACITY})`;

    // Faint cone showing where the person is predicted to go. It covers exactly
    // the region robots yield from, and fades with distance (less certain further out).
    function drawIntentCone() {
        if (person.confidence < 0.02) return;

        const px = person.x;
        const py = person.y;
        const hx = person.hx;
        const hy = person.hy;
        const len = person.coneLength;
        const farHalf = PATH_HALF_WIDTH + len * Math.tan(person.coneHalfAngle);

        const gradient = ctx.createRadialGradient(px, py, 0, px, py, len * 1.1);
        gradient.addColorStop(0, `rgba(${coneRGB}, ${CONE_OPACITY * person.confidence})`);
        gradient.addColorStop(1, `rgba(${coneRGB}, 0)`);

        ctx.beginPath();
        ctx.moveTo(px - hy * PATH_HALF_WIDTH, py + hx * PATH_HALF_WIDTH);
        ctx.lineTo(px + hx * len - hy * farHalf, py + hy * len + hx * farHalf);
        ctx.quadraticCurveTo(
            px + hx * len * 1.15, py + hy * len * 1.15,
            px + hx * len + hy * farHalf, py + hy * len - hx * farHalf
        );
        ctx.lineTo(px + hy * PATH_HALF_WIDTH, py - hx * PATH_HALF_WIDTH);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();
    }

    // ---------------------------------------------------------------
    // Drawing the scenes, on their own layer above the robots
    // ---------------------------------------------------------------
    function strokePath(points, color, lineWidth) {
        if (points.length < 2) return;
        sketchCtx.beginPath();
        points.forEach((p, i) => (i === 0 ? sketchCtx.moveTo(p.x, p.y) : sketchCtx.lineTo(p.x, p.y)));
        sketchCtx.strokeStyle = color;
        sketchCtx.lineWidth = lineWidth;
        sketchCtx.stroke();
    }

    function drawWalker(alpha) {
        sketchCtx.beginPath();
        sketchCtx.arc(walker.x, walker.y, 6.5, 0, Math.PI * 2);
        sketchCtx.fillStyle = `rgba(${coneRGB}, ${alpha})`;
        sketchCtx.fill();
        sketchCtx.beginPath();
        sketchCtx.arc(walker.x, walker.y, 11, 0, Math.PI * 2);
        sketchCtx.strokeStyle = `rgba(${coneRGB}, ${alpha * 0.45})`;
        sketchCtx.lineWidth = 1.5;
        sketchCtx.stroke();
    }

    function drawPrediction(alpha) {
        const views = viewCount();

        // Lines of sight from the closest robots
        sketchCtx.setLineDash([3, 4]);
        robots
            .filter((robot) => robot.index < SCENE_TEAM.predict)
            .map((robot) => ({ robot, dist: Math.hypot(robot.x - walker.x, robot.y - walker.y) }))
            .sort((a, b) => a.dist - b.dist)
            .slice(0, views)
            .forEach(({ robot }) => strokePath([robot, walker], `rgba(${inkRGB}, ${0.5 * alpha})`, 1));
        sketchCtx.setLineDash([]);

        // Where the person is probably going
        const { x, y, hx, hy } = walker;
        const near = 10;
        const far = near + PREDICTION_LENGTH * Math.tan(predictionHalfAngle());
        const tipX = x + hx * PREDICTION_LENGTH;
        const tipY = y + hy * PREDICTION_LENGTH;
        sketchCtx.beginPath();
        sketchCtx.moveTo(x - hy * near, y + hx * near);
        sketchCtx.lineTo(tipX - hy * far, tipY + hx * far);
        sketchCtx.quadraticCurveTo(x + hx * PREDICTION_LENGTH * 1.16, y + hy * PREDICTION_LENGTH * 1.16, tipX + hy * far, tipY - hx * far);
        sketchCtx.lineTo(x + hy * near, y - hx * near);
        sketchCtx.closePath();
        sketchCtx.fillStyle = `rgba(${coneRGB}, ${(0.1 + 0.05 * views) * alpha})`;
        sketchCtx.fill();

        drawWalker(alpha);
    }

    function drawTeammates(alpha) {
        const range = 26 + (LINK_RANGE - 26) * easeInOut(scenes.clock.teammates / 1.6);
        for (let i = 0; i < SCENE_TEAM.teammates; i++) {
            for (let j = i + 1; j < SCENE_TEAM.teammates; j++) {
                const dist = Math.hypot(robots[i].x - robots[j].x, robots[i].y - robots[j].y);
                if (dist >= range) continue;
                const strength = Math.min(0.75, 1.25 * (1 - dist / range));
                strokePath([robots[i], robots[j]], `hsla(212, 70%, ${sceneLightness}%, ${strength * alpha})`, 1.25);
            }
        }
        for (const { sender, radius } of scenes.pings) {
            sketchCtx.beginPath();
            sketchCtx.arc(sender.x, sender.y, radius, 0, Math.PI * 2);
            sketchCtx.strokeStyle = `rgba(${coneRGB}, ${0.55 * (1 - radius / PING_RANGE) * alpha})`;
            sketchCtx.lineWidth = 1.25;
            sketchCtx.stroke();
        }
    }

    function drawSharedMap(alpha) {
        const time = scenes.clock.map;

        // The shared grid
        const halfX = Math.floor((stage.width / 2 + 4) / GRID_SIZE) * GRID_SIZE;
        const halfY = Math.floor((stage.height / 2 + 4) / GRID_SIZE) * GRID_SIZE;
        sketchCtx.beginPath();
        for (let x = -halfX; x <= halfX; x += GRID_SIZE) {
            sketchCtx.moveTo(stage.x + x, stage.y - halfY);
            sketchCtx.lineTo(stage.x + x, stage.y + halfY);
        }
        for (let y = -halfY; y <= halfY; y += GRID_SIZE) {
            sketchCtx.moveTo(stage.x - halfX, stage.y + y);
            sketchCtx.lineTo(stage.x + halfX, stage.y + y);
        }
        sketchCtx.strokeStyle = `rgba(${inkRGB}, ${0.17 * easeInOut((time - 0.3) / 1.5) * alpha})`;
        sketchCtx.lineWidth = 1;
        sketchCtx.stroke();

        // Everyone's path so far
        const team = robots.slice(0, SCENE_TEAM.map);
        team.forEach((robot) => strokePath(robot.trail, `hsla(${robot.baseColor}, 70%, ${sceneLightness}%, ${0.5 * alpha})`, 1.25));
        strokePath(walker.trail, `rgba(${coneRGB}, ${0.75 * alpha})`, 1.75);

        // Each robot's own axes turn until they all agree (x in red, y in green, like in RViz)
        const disagreement = 1 - easeInOut((time - 0.5) / 1.3);
        for (const robot of team) {
            const c = Math.cos(robot.north * disagreement) * AXIS_LENGTH;
            const s = Math.sin(robot.north * disagreement) * AXIS_LENGTH;
            strokePath([robot, { x: robot.x + c, y: robot.y + s }], `rgba(226, 75, 74, ${alpha})`, 2);
            strokePath([robot, { x: robot.x + s, y: robot.y - c }], `rgba(99, 153, 34, ${alpha})`, 2);
        }

        drawWalker(alpha);
    }

    let sketchIsBlank = true;

    function drawScenes() {
        const { predict, teammates, map } = scenes.blend;
        const nothingToDraw = Math.max(predict, teammates, map) < 0.01;
        if (nothingToDraw && sketchIsBlank) return;

        sketchCtx.setTransform(1, 0, 0, 1, 0, 0);
        sketchCtx.clearRect(0, 0, sketch.width, sketch.height);
        sketchIsBlank = nothingToDraw;
        if (nothingToDraw) return;

        useScreenCoordinates(sketchCtx);
        if (predict >= 0.01) drawPrediction(predict);
        if (teammates >= 0.01) drawTeammates(teammates);
        if (map >= 0.01) drawSharedMap(map);
    }

    // Direction indicators of a group of robots. They share one style, so draw them in a single path
    function drawDirections(group, lineLen, color) {
        ctx.beginPath();
        for (let i = 0; i < group.length; i++) {
            const r = group[i];
            const speed = Math.sqrt(r.vx * r.vx + r.vy * r.vy);
            if (speed === 0) continue;
            ctx.moveTo(r.x, r.y);
            ctx.lineTo(r.x + (r.vx / speed) * lineLen, r.y + (r.vy / speed) * lineLen);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
    }

    // Animation loop
    function animate(currentTime) {
        // Delta time for consistent speed, clamped so a long pause doesn't teleport robots
        const deltaTime = currentTime - lastTime;
        lastTime = currentTime;
        const deltaMultiplier = Math.min(Math.max(deltaTime / TARGET_FRAME_TIME, 0), MAX_DELTA_MULTIPLIER);

        if (hasScenes) updateScenes(deltaMultiplier);
        const performing = scenes.active !== null || stageOnly;

        if (stageOnly) {
            // Nothing to see while the stage is scrolled out of view
            if (stageVisibility() === 0) {
                requestAnimationFrame(animate);
                return;
            }
            useScreenCoordinates(ctx);
        }

        // Fade out the previous frame for the trail effect
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = TRAIL_FADE;
        if (stageOnly) {
            ctx.fillRect(stage.frame.left, stage.frame.top, stage.frame.width, stage.frame.height);
        } else {
            ctx.fillRect(0, 0, width, height);
        }
        ctx.globalCompositeOperation = 'source-over';

        if (performing) {
            person.tracking = false; // the cursor is picked up again once the scene is over
            person.confidence = 0;
        } else {
            updatePerson(deltaMultiplier);
        }

        // Breathe when the person has stood still and the ring has formed
        const mouseIsStill = checkMouseStill(deltaMultiplier);
        let pulseForce = 0;

        if (person.tracking && mouseIsStill && isRingFormed()) {
            pulsePhase += PULSE_SPEED * deltaMultiplier;
            pulseForce = Math.sin(pulsePhase);
        } else {
            pulsePhase = 0;
        }
        const absPulse = Math.abs(pulseForce);

        drawIntentCone();

        for (let i = 0; i < robots.length; i++) {
            const robot = robots[i];
            if (performing) {
                robot.perform(robots, deltaMultiplier);
            } else {
                robot.update(robots, pulseForce, deltaMultiplier);
            }
            const presence = !performing ? 1 : robot.onStage() ? ON_STAGE_PRESENCE : OFF_STAGE_PRESENCE;
            robot.presence += (presence - robot.presence) * Math.min(1, 0.08 * deltaMultiplier);
            robot.draw(pulseForce, absPulse);
        }

        const lineLen = (12 + absPulse * 4) * 2;
        if (!performing) {
            drawDirections(robots, lineLen, DIRECTION_STROKE);
        } else {
            // On the shared map the robots show their axes instead
            if (scenes.active !== 'map') {
                drawDirections(robots.filter((r) => r.onStage()), lineLen, `rgba(${inkRGB}, ${ROBOT_OPACITY})`);
            }
            drawDirections(robots.filter((r) => !r.onStage()), lineLen, `rgba(${inkRGB}, ${ROBOT_OPACITY * OFF_STAGE_PRESENCE})`);
        }

        if (hasScenes) drawScenes();

        requestAnimationFrame(animate);
    }

    function start() {
        updateThemeColors();
        if (hasScenes) bindQuestions();

        // Recompute theme colors only when the theme changes. The theme switch
        // animates colors (~500ms in theme.js), so read them again afterwards.
        let themeTimer = null;
        const onThemeChange = () => {
            updateThemeColors();
            clearTimeout(themeTimer);
            themeTimer = setTimeout(updateThemeColors, 600);
        };
        new MutationObserver(onThemeChange).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme'],
        });
        if (window.matchMedia) {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            if (mq.addEventListener) mq.addEventListener('change', onThemeChange);
        }

        lastTime = performance.now();
        requestAnimationFrame(animate);
    }

    // Start animation when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
