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
 */

(function() {
    'use strict';

    // Disable swarm animation on mobile devices (no mouse interaction anyway)
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
        || (window.matchMedia && window.matchMedia('(max-width: 768px)').matches)
        || ('ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches);

    if (isMobile) return;

    const canvas = document.getElementById('swarm-canvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });

    let mouse = { x: null, y: null };
    let lastMouse = { x: null, y: null };
    let mouseStillTime = 0;
    let mouseOnScreen = false;
    const robots = [];
    const NUM_ROBOTS = 50;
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

    function updateThemeColors() {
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
        mouse.x = e.clientX;
        mouse.y = e.clientY;
        mouseOnScreen = true;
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

    // Robot class
    class Robot {
        constructor() {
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

            // Glow effect during pulse
            if (absPulse > 0.3) {
                ctx.beginPath();
                ctx.arc(this.x, this.y, currentRadius * 2, 0, Math.PI * 2);
                ctx.fillStyle = `hsla(${hue}, 70%, 50%, ${ROBOT_OPACITY * 0.3})`;
                ctx.fill();
            }

            // Robot body
            ctx.beginPath();
            ctx.arc(this.x, this.y, currentRadius, 0, Math.PI * 2);
            ctx.fillStyle = `hsla(${hue}, 70%, ${lightness}%, ${ROBOT_OPACITY})`;
            ctx.fill();
        }
    }

    // Create robots
    for (let i = 0; i < NUM_ROBOTS; i++) {
        robots.push(new Robot());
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

    // Animation loop
    function animate(currentTime) {
        // Delta time for consistent speed, clamped so a long pause doesn't teleport robots
        const deltaTime = currentTime - lastTime;
        lastTime = currentTime;
        const deltaMultiplier = Math.min(Math.max(deltaTime / TARGET_FRAME_TIME, 0), MAX_DELTA_MULTIPLIER);

        // Fade out the previous frame for the trail effect
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = TRAIL_FADE;
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'source-over';

        updatePerson(deltaMultiplier);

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
            robots[i].update(robots, pulseForce, deltaMultiplier);
            robots[i].draw(pulseForce, absPulse);
        }

        // All direction indicators share one style, so draw them in a single path
        const lineLen = (12 + absPulse * 4) * 2;
        ctx.beginPath();
        for (let i = 0; i < robots.length; i++) {
            const r = robots[i];
            const speed = Math.sqrt(r.vx * r.vx + r.vy * r.vy);
            if (speed === 0) continue;
            ctx.moveTo(r.x, r.y);
            ctx.lineTo(r.x + (r.vx / speed) * lineLen, r.y + (r.vy / speed) * lineLen);
        }
        ctx.strokeStyle = DIRECTION_STROKE;
        ctx.lineWidth = 2;
        ctx.stroke();

        requestAnimationFrame(animate);
    }

    function start() {
        updateThemeColors();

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
