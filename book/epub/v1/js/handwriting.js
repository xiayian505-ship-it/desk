/* Editable freehand drawing, independent of font generation and storage. */
(function () {
    "use strict";
    const element = (id) => document.getElementById(id);
    let drawing = null;
    let redo_stack = [];
    let active_stroke = null;
    let callback = null;
    let eraser = false;
    let dark = false;

    function render_strokes(canvas, data) {
        const context = canvas.getContext("2d");
        context.clearRect(0, 0, canvas.width, canvas.height);
        for (const stroke of data.strokes) {
            context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
            context.strokeStyle = stroke.color;
            context.fillStyle = stroke.color;
            context.lineCap = "round";
            context.lineJoin = "round";
            for (let index = 0; index < stroke.points.length; index += 1) {
                const point = stroke.points[index];
                const previous = stroke.points[Math.max(0, index - 1)];
                const width = stroke.width * point.pressure;
                context.lineWidth = width;
                context.beginPath();
                if (index === 0) {
                    context.arc(point.x * canvas.width, point.y * canvas.height, width / 2, 0, 2 * Math.PI);
                    context.fill();
                } else {
                    context.moveTo(previous.x * canvas.width, previous.y * canvas.height);
                    context.lineTo(point.x * canvas.width, point.y * canvas.height);
                    context.stroke();
                }
            }
        }
        context.globalCompositeOperation = "source-over";
    }

    function render() {
        const canvas = element("hand_canvas");
        canvas.width = Math.round(1000 * Math.min(1, drawing.ratio));
        canvas.height = Math.round(1000 / Math.max(1, drawing.ratio));
        canvas.style.aspectRatio = String(drawing.ratio);
        // Keep displayed pixels at the same aspect ratio as the bitmap.
        canvas.style.width = `min(100%, ${48 * drawing.ratio}dvh)`;
        canvas.style.height = "auto";
        canvas.style.background = dark ? "#333333" : drawing.background === "transparent" ? "white" : drawing.background;
        render_strokes(canvas, drawing);
    }

    function png() {
        const source = element("hand_canvas");
        const context = source.getContext("2d");
        const pixels = context.getImageData(0, 0, source.width, source.height).data;
        let left = source.width, right = -1, top = source.height, bottom = -1;
        for (let y = 0; y < source.height; y += 1) {
            for (let x = 0; x < source.width; x += 1) {
                if (pixels[(y * source.width + x) * 4 + 3]) {
                    left = Math.min(left, x);
                    right = Math.max(right, x);
                    top = Math.min(top, y);
                    bottom = Math.max(bottom, y);
                }
            }
        }
        if (right < 0) {
            throw new Error("尚無筆跡");
        }
        if (drawing.crop) {
            left = Math.max(0, left - 12);
            top = Math.max(0, top - 12);
            right = Math.min(source.width - 1, right + 12);
            bottom = Math.min(source.height - 1, bottom + 12);
        } else {
            left = top = 0;
            right = source.width - 1;
            bottom = source.height - 1;
        }
        const output = document.createElement("canvas");
        output.width = right - left + 1;
        output.height = bottom - top + 1;
        const target = output.getContext("2d");
        if (drawing.background !== "transparent") {
            target.fillStyle = drawing.background;
            target.fillRect(0, 0, output.width, output.height);
        }
        target.drawImage(source, left, top, output.width, output.height, 0, 0, output.width, output.height);
        return output.toDataURL("image/png");
    }

    function point(event) {
        const bounds = element("hand_canvas").getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
            y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
            pressure: event.pointerType === "pen" ? Math.max(0.15, event.pressure) : 1
        };
    }

    function open(on_accept, saved = null, ratio = 2) {
        drawing = saved ? structuredClone(saved) : { ratio, background: "transparent", crop: false, strokes: [] };
        redo_stack = [];
        active_stroke = null;
        eraser = dark = false;
        element("hand_eraser").textContent = "橡皮擦";
        callback = on_accept;
        element("hand_ratio").value = String(drawing.ratio);
        element("hand_background").value = drawing.background;
        element("hand_crop").checked = drawing.crop;
        element("hand_dialog").showModal();
        render();
    }

    function bind() {
        const canvas = element("hand_canvas");
        canvas.addEventListener("pointerdown", (event) => {
            if (active_stroke || event.button !== 0) return;
            event.preventDefault();
            canvas.setPointerCapture(event.pointerId);
            active_stroke = { color: element("hand_color").value, width: Number(element("hand_width").value), erase: eraser, points: [point(event)] };
            drawing.strokes.push(active_stroke);
            redo_stack = [];
            render_strokes(canvas, drawing);
        });
        canvas.addEventListener("pointermove", (event) => {
            if (!active_stroke || !canvas.hasPointerCapture(event.pointerId)) return;
            for (const sample of (event.getCoalescedEvents?.().length ? event.getCoalescedEvents() : [event])) {
                active_stroke.points.push(point(sample));
            }
            render_strokes(canvas, drawing);
        });
        for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
            canvas.addEventListener(name, () => { active_stroke = null; });
        }
        element("hand_ratio").onchange = () => {
            drawing.ratio = Number(element("hand_ratio").value);
            render();
        };
        element("hand_background").onchange = () => {
            drawing.background = element("hand_background").value;
            render();
        };
        element("hand_crop").onchange = () => { drawing.crop = element("hand_crop").checked; };
        element("hand_undo").onclick = () => {
            if (drawing.strokes.length) redo_stack.push(drawing.strokes.pop());
            render();
        };
        element("hand_redo").onclick = () => {
            if (redo_stack.length) drawing.strokes.push(redo_stack.pop());
            render();
        };
        element("hand_clear").onclick = () => {
            if (confirm("清空筆跡？")) {
                drawing.strokes = [];
                redo_stack = [];
                render();
            }
        };
        element("hand_eraser").onclick = () => {
            eraser = !eraser;
            element("hand_eraser").textContent = eraser ? "切換筆" : "橡皮擦";
        };
        element("hand_dark").onclick = () => {
            dark = !dark;
            render();
        };
        element("hand_accept").onclick = () => {
            try {
                const data_url = png();
                callback({ data_url, handwriting: structuredClone(drawing) });
                element("hand_dialog").close();
            } catch (error) {
                alert(error.message);
            }
        };
        element("hand_download").onclick = () => {
            try {
                const link = document.createElement("a");
                link.href = png();
                link.download = "handwriting.png";
                link.click();
            } catch (error) {
                alert(error.message);
            }
        };
        element("hand_cancel").onclick = () => element("hand_dialog").close();
    }

    window.SlowHandwriting = { open, bind };
}());
