---
layout: page
title: Human-Robot Interaction
description: Enabling robots to understand and anticipate human behavior
img: assets/img/publication_preview/ral1.png
importance: 1
category: research
related_publications: false
---

My work in human-robot interaction focuses on enabling robots to perceive, predict, and respond to human intent. The application is not limited to industrial settings, but also healthcare and rehab.

 <!-- in shared workspaces—particularly in industrial settings where safety and efficiency depend on seamless collaboration. -->

---

<details>
<summary><strong>Human activity recognition for effective rehabilitation (Ongoing)</strong></summary>

Human activity recognition is a crucial capability for effective, AI-assisted rehabilitation. This ongoing project explores learning-based perception methods to understand and anticipate human motion, with the goal of enabling more personalized and effective rehabilitation techniques. The work is being developed in collaboration with a multidisciplinary team of health professionals and artists.

</details>

---


<details>
<summary><strong>Decentralized Perception for Human Intent Prediction — IEEE RA-L | IROS 2025</strong></summary>

<div class="mt-3" markdown="1">
<div class="float-right ml-3 mb-2" style="width: 33.33%; max-width: 420px;">
    {% include figure.liquid loading="eager" path="assets/img/publication_preview/ral1.png" title="Decentralized shared perception for intent prediction" class="img-fluid rounded z-depth-1" %}
</div> 

Predicting human actions in industrial environments is essential for safe and effective human-robot collaboration. In practice, robots often operate with partial views, occlusions, and sensor noise, making reliable intent inference difficult from a single perspective.

This work introduces a decentralized shared-perception framework for mobile robots. Each robot builds a spatial graph of the human and surrounding objects, shares compact information with its neighbors, and fuses these observations over time to infer the human's ongoing action. A swarm-inspired consensus mechanism then aligns the robots' predictions into a unified team-level interpretation, improving robustness in dynamic settings.

Key contributions:

- Spatial understanding via graph neural networks to model human-object relations.
- Temporal understanding that aggregates information from multiple robots in a decentralized manner.
- A consensus mechanism that helps predictions converge across the team, increasing resilience.
- Empirical results showing improved accuracy with more robots and longer temporal context.

<p>
Explore this <a href="https://initrobots.ca/spwi">page</a> to dive deeper into the workings of this model. Read the paper <a href="https://doi.org/10.1109/LRA.2025.3566610">here</a> (<a href="https://arxiv.org/abs/2501.04193">free preprint</a>). For an overview, see the video below (it may take a while to load).
</p>

<div class="row mt-3">
    <div class="col-sm mt-3 mt-md-0">
        {% include video.liquid path="assets/video/ralv4.mp4" class="img-fluid rounded z-depth-1" controls=true autoplay=true muted=true loop=true %}
    </div>
</div>
</div>
</details>

---