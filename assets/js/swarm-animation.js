/**
 * Swarm Robotics Animation
 * A canvas-based flocking simulation that follows the mouse cursor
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

    // Pulsation settings
    let pulsePhase = 0;
    const PULSE_SPEED = 0.02;
    const CONVERGE_THRESHOLD = 100;
    const STILL_TIME_THRESHOLD = 60;

    // Delta time for consistent speed across displays
    let lastTime = performance.now();
    const TARGET_FPS = 60;
    const TARGET_FRAME_TIME = 1000 / TARGET_FPS;
    const MAX_DELTA_MULTIPLIER = 3; // avoid huge jumps after tab switches / hiccups

    // Performance: cap the number of pixels the canvas actually renders.
    // The full-screen trail fill each frame costs O(pixels), so on large
    // monitors we render at a lower internal resolution and let CSS scale it up.
    // The robots are faint (10% opacity), so the softness is not noticeable.
    const MAX_RENDER_PIXELS = 1280 * 960;

    // Logical (CSS pixel) size of the simulation area
    let width = window.innerWidth;
    let height = window.innerHeight;

    // Precomputed squared distances for neighbor checks
    const SEP_DIST_SQ = 30 * 30;
    const ALIGN_DIST_SQ = 60 * 60;
    const COH_DIST_SQ = 80 * 80;
    const WANDER_SEP_DIST_SQ = 25 * 25;

    // Cached trail fill style (recomputed only when the theme changes)
    let trailFillStyle = 'rgba(245, 245, 245, 0.3)';

    function updateTrailFillStyle() {
        const bgColor = getComputedStyle(document.body).backgroundColor || '';
        const parts = bgColor.match(/[\d.]+/g);
        if (parts && parts.length >= 3) {
            trailFillStyle = `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, 0.3)`;
        } else {
            trailFillStyle = 'rgba(245, 245, 245, 0.3)';
        }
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

    // Check if swarm is centered around mouse
    function isSwarmCentered() {
        if (mouse.x === null || mouse.y === null) return false;

        let totalDist = 0;
        for (let i = 0; i < robots.length; i++) {
            const dx = robots[i].x - mouse.x;
            const dy = robots[i].y - mouse.y;
            totalDist += Math.sqrt(dx * dx + dy * dy);
        }
        const avgDist = totalDist / robots.length;
        return avgDist < CONVERGE_THRESHOLD;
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
        }

        update(robots, pulseForce, deltaMultiplier = 1) {
            const padding = this.radius;
            const bounce = 0.8;

            if (mouseOnScreen && mouse.x !== null && mouse.y !== null) {
                // === FLOCKING MODE (mouse on screen) ===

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

                // Mouse attraction with pulsation
                const dx = mouse.x - this.x;
                const dy = mouse.y - this.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist > 0) {
                    const attractionStrength = 0.08;

                    if (pulseForce !== 0) {
                        if (pulseForce > 0) {
                            this.vx -= (dx / dist) * pulseForce * 0.25;
                            this.vy -= (dy / dist) * pulseForce * 0.25;
                        } else {
                            this.vx += (dx / dist) * Math.abs(pulseForce) * 0.15;
                            this.vy += (dy / dist) * Math.abs(pulseForce) * 0.15;
                        }
                    } else {
                        this.vx += (dx / dist) * attractionStrength;
                        this.vy += (dy / dist) * attractionStrength;
                    }
                }

                // Bounce off walls in flocking mode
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
                // === WANDERING MODE (mouse off screen) ===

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

            // Dynamic max speed based on pulse
            const currentMaxSpeed = this.maxSpeed + Math.abs(pulseForce) * 1;

            // Limit speed
            const speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);
            if (speed > currentMaxSpeed) {
                this.vx = (this.vx / speed) * currentMaxSpeed;
                this.vy = (this.vy / speed) * currentMaxSpeed;
            }

            // Minimum speed in wandering mode
            if (!mouseOnScreen && speed < 0.5) {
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

    // Animation loop
    function animate(currentTime) {
        // Delta time for consistent speed, clamped so a long pause doesn't teleport robots
        const deltaTime = currentTime - lastTime;
        lastTime = currentTime;
        const deltaMultiplier = Math.min(Math.max(deltaTime / TARGET_FRAME_TIME, 0), MAX_DELTA_MULTIPLIER);

        // Semi-transparent background fill for the trail effect
        ctx.fillStyle = trailFillStyle;
        ctx.fillRect(0, 0, width, height);

        // Check if we should pulse
        const mouseIsStill = checkMouseStill(deltaMultiplier);
        const swarmCentered = isSwarmCentered();

        let pulseForce = 0;

        if (mouseOnScreen && mouseIsStill && swarmCentered) {
            pulsePhase += PULSE_SPEED * deltaMultiplier;
            pulseForce = Math.sin(pulsePhase);
        } else {
            pulsePhase = 0;
        }
        const absPulse = Math.abs(pulseForce);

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
        updateTrailFillStyle();

        // Recompute the trail color only when the theme changes. The theme switch
        // animates the background (~500ms in theme.js), so read it again afterwards.
        let themeTimer = null;
        const onThemeChange = () => {
            updateTrailFillStyle();
            clearTimeout(themeTimer);
            themeTimer = setTimeout(updateTrailFillStyle, 600);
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
