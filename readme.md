# FaceID

- Exactly three visible primary actions: **Start Camera**, **Enrol Face**, and **Authenticate**.
- A three-stage progress panel for FaceNet identity, MiniFASNet passive liveness and MediaPipe active liveness.
- Clear, human-readable movement instructions and authentication success/failure states.
- Collapsible **Developer / Demo Tools** containing **Verify Identity**, **Check Liveness**, **Authenticate (5 Frames)**, **Start Active Liveness**, raw response data, per-frame diagnostics and tracking scores.
- The original template's inline JavaScript is now in `static/js/main.js`; the component presentation helpers are in `static/js/ui_state.js`.


## Testing

1. Confirm the face oval is **hidden** when the page loads.
2. Click **Start Camera**: preview and oval should appear; status indicates the camera is on.
3. Face the camera until the ring is fully green; **Enrol Face** and **Authenticate** become enabled.
4. Click **Enrol Face**, and check that three quality-checked frames result in one stored FaceNet embedding.
5. Click **Authenticate** and complete the random MediaPipe challenge. The stages should progress from *Checking* to *Passed*, with a plain-English final result.
6. Expand **Developer / Demo Tools**, and verify the four previous test actions still function and technical results remain available.
