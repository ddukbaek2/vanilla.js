//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { writeValue } from "./scenedata.js";
import { clampValue, roundValue } from "./scenemath.js";
import { createButton, createElement, NumberField, SelectField, setPressed } from "./viewercontrols.js";
import { createIcon } from "./viewericon.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 재생을 멈추거나 이은 문서. (멈춘 때의 시각을 적는다)
//==============================================================================
/**
 * @param { SceneDocument } document - 고치고 있는 씬.
 * @param { object } data - 씬 문서.
 * @param { string } name - 물체의 이름.
 * @param { boolean } isPlaying - 재생할지.
 * @returns { object } 고친 문서.
 */
export function writePlaying(document, data, name, isPlaying) {
	const path = ["objects", { name: name }, "animation"];
	if (isPlaying) {
		return writeValue(data, [...path, "isPlaying"], undefined);
	}
	return writeValue(writeValue(data, [...path, "isPlaying"], false), [...path, "time"], roundValue(document.getScene().findObject(name).getAnimationTime(), 4));
}


//==============================================================================
// 화면 아래의 재생 막대. (고른 모델, 없으면 클립이 도는 첫 모델, 클립이 없으면 나오지 않는다)
//==============================================================================
export class AnimationBar {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLButtonElement } */ #playButton;
	/** @private @type { HTMLButtonElement } */ #loopButton;
	/** @private @type { SelectField } */ #clipField;
	/** @private @type { NumberField } */ #speedField;
	/** @private @type { HTMLElement } */ #trackElement;
	/** @private @type { HTMLElement } */ #timeElement;
	/** @private @type { HTMLElement } */ #nameElement;
	/** @private @type { string | null } */ #targetName;
	/** @private @type { boolean } */ #isLooped;
	/** @private @type { boolean } */ #isScrubbing;
	/** @private @type { number } */ #previousTime;

	constructor(document) {
		this.#document = document;
		this.#targetName = null;
		this.#isLooped = true;
		this.#isScrubbing = false;
		this.#previousTime = 0;
		this.#playButton = createButton({ icon: "play", title: readViewerText("isPlaying"), className: "playButton", click: () => this.togglePlaying() });
		this.#loopButton = createButton({ icon: "loop", title: readViewerText("loop"), isPressed: true, click: () => {
			this.#isLooped = !this.#isLooped;
			setPressed(this.#loopButton, this.#isLooped);
		} });
		this.#clipField = new SelectField({
			label: readViewerText("clip"), readItems: () => [...this.#readClipNameList().map((name) => ({ value: name, text: name })), { value: "", text: readViewerText("restPose") }],
			change: (name) => this.selectClip(name),
		});
		this.#speedField = new NumberField({
			label: readViewerText("timeScale"), minimum: 0, maximum: 3, step: 0.05, unit: "x",
			input: (value) => {
				this.#document.beginInteraction();
				this.#document.preview(writeValue(this.#document.getData(), [...this.#readPath(), "timeScale"], value === 1 ? undefined : value));
			},
			commit: () => this.#document.commitInteraction("timeScale"),
		});
		this.#trackElement = createElement("div", "timeTrack", { tabindex: "0", role: "slider", "aria-label": readViewerText("clipTime") }, [createElement("span", "timeFill")]);
		this.#timeElement = createElement("span", "timeText");
		this.#nameElement = createElement("span", "animationName");
		this.#element = createElement("div", "animationBar", { hidden: true, "aria-label": readViewerText("animation") }, [this.#playButton, this.#loopButton, this.#nameElement, this.#clipField.getElement(), this.#trackElement, this.#timeElement, this.#speedField.getElement()]);
		this.#listenTrack();
	}

	getElement() {
		return this.#element;
	}

	#readPath() {
		return ["objects", { name: this.#targetName }, "animation"];
	}

	#readSceneObject(name) {
		const scene = this.#document.getScene();
		return scene !== null ? scene.findObject(name) : null;
	}

	#readClipNameList() {
		const sceneObject = this.#targetName !== null ? this.#readSceneObject(this.#targetName) : null;
		return sceneObject !== null ? sceneObject.getAnimationNameList() : [];
	}

	#readAnimation() {
		const object = this.#targetName !== null ? this.#document.getLayout().findObject(this.#targetName) : null;
		return object !== null && object.animation !== undefined ? object.animation : null;
	}

	#readDuration() {
		const animation = this.#readAnimation();
		const sceneObject = this.#readSceneObject(this.#targetName);
		if (animation === null || sceneObject === null || sceneObject.getModel() === null) {
			return 0;
		}
		const clipList = sceneObject.getModel().getAnimationList();
		const clip = clipList.find((entry) => entry.name === animation.clip);
		return clip !== undefined ? clip.duration : (clipList.length > 0 ? clipList[0].duration : 0);
	}

	//==============================================================================
	// 다룰 모델 고르고 칸 맞추기.
	//==============================================================================
	refresh() {
		const hasClips = (name) => {
			const sceneObject = this.#readSceneObject(name);
			return sceneObject !== null && sceneObject.getAnimationNameList().length > 0;
		};
		const selectedName = this.#document.getSelectedObjectNameList().find(hasClips);
		if (selectedName !== undefined) {
			this.#targetName = selectedName;
		}
		else if (this.#targetName === null || !hasClips(this.#targetName)) {
			const modelList = this.#document.getLayout().getObjects().filter((object) => object.model !== undefined);
			const animated = modelList.find((object) => object.animation !== undefined && hasClips(object.name));
			const first = animated !== undefined ? animated : modelList.find((object) => hasClips(object.name));
			this.#targetName = first !== undefined ? first.name : null;
		}
		this.#element.hidden = this.#targetName === null;
		if (this.#targetName === null) {
			return;
		}
		const animation = this.#readAnimation();
		const isPlaying = animation !== null && animation.isPlaying !== false;
		this.#playButton.firstChild.replaceWith(createIcon(isPlaying ? "pause" : "play"));
		this.#playButton.title = readViewerText(isPlaying ? "pause" : "isPlaying");
		this.#playButton.setAttribute("aria-label", this.#playButton.title);
		this.#nameElement.textContent = this.#targetName;
		this.#clipField.setValue(animation === null ? "" : (animation.clip !== undefined ? animation.clip : this.#readClipNameList()[0]));
		this.#speedField.setValue(animation !== null && animation.timeScale !== undefined ? animation.timeScale : 1);
	}

	//==============================================================================
	// 프레임마다 시각 따라가기. (되풀이를 껐으면 끝에서 멈춘다)
	//==============================================================================
	follow() {
		if (this.#targetName === null || this.#element.hidden) {
			return;
		}
		const sceneObject = this.#readSceneObject(this.#targetName);
		const duration = this.#readDuration();
		const animation = this.#readAnimation();
		const time = sceneObject !== null ? sceneObject.getAnimationTime() : 0;
		if (!this.#isLooped && !this.#isScrubbing && animation !== null && animation.isPlaying !== false && duration > 0 && System.Math.floor(time / duration) > System.Math.floor(this.#previousTime / duration) && time > this.#previousTime) {
			const endTime = roundValue((System.Math.floor(this.#previousTime / duration) + 1) * duration - 0.0002, 4);
			this.#document.change("isPlaying", writeValue(writeValue(this.#document.getData(), [...this.#readPath(), "isPlaying"], false), [...this.#readPath(), "time"], endTime), { isView: true });
		}
		this.#previousTime = time;
		const shownTime = duration > 0 ? time % duration : 0;
		this.#trackElement.style.setProperty("--fill", (duration > 0 ? shownTime / duration * 100 : 0).toFixed(2) + "%");
		const text = `${shownTime.toFixed(2)} / ${duration.toFixed(2)}`;
		if (this.#timeElement.textContent !== text) {
			this.#timeElement.textContent = text;
		}
	}

	//==============================================================================
	// 재생과 멈춤. (기본 자세면 첫 클립을 건다)
	//==============================================================================
	togglePlaying() {
		if (this.#targetName === null) {
			return;
		}
		const animation = this.#readAnimation();
		if (animation === null) {
			this.selectClip(this.#readClipNameList()[0]);
			return;
		}
		const isPlaying = animation.isPlaying !== false;
		let data = writePlaying(this.#document, this.#document.getData(), this.#targetName, !isPlaying);
		const duration = this.#readDuration();
		if (!isPlaying && !this.#isLooped && animation.time !== undefined && animation.time % duration > duration - 0.001) {
			data = writeValue(data, [...this.#readPath(), "time"], 0); // 끝에서 멈춘 것은 처음부터.
		}
		this.#document.change(isPlaying ? "pause" : "isPlaying", data, { isView: true });
	}

	selectClip(name) {
		const animation = this.#readAnimation();
		if (name === "") {
			this.#document.change("animation", writeValue(this.#document.getData(), this.#readPath(), undefined));
			return;
		}
		const next = { ...(animation !== null ? animation : {}), clip: name };
		delete next.time;
		delete next.isPlaying;
		this.#document.change("animation", writeValue(this.#document.getData(), this.#readPath(), next));
	}

	#listenTrack() {
		const track = this.#trackElement;
		const seek = (time) => {
			this.#document.beginInteraction();
			const data = writeValue(this.#document.getData(), [...this.#readPath(), "isPlaying"], false);
			this.#document.preview(writeValue(data, [...this.#readPath(), "time"], roundValue(clampValue(time, 0, System.Math.max(0, this.#readDuration() - 0.0002)), 4)));
		};
		const seekPointer = (pointerEvent) => {
			if (this.#readAnimation() !== null) {
				const rect = track.getBoundingClientRect();
				seek((pointerEvent.clientX - rect.left) / rect.width * this.#readDuration());
			}
		};
		track.addEventListener("pointerdown", (pointerEvent) => {
			this.#isScrubbing = true;
			track.setPointerCapture(pointerEvent.pointerId);
			seekPointer(pointerEvent);
		});
		track.addEventListener("pointermove", (pointerEvent) => {
			if (this.#isScrubbing) {
				seekPointer(pointerEvent);
			}
		});
		for (const eventName of ["pointerup", "pointercancel"]) {
			track.addEventListener(eventName, () => {
				if (this.#isScrubbing) {
					this.#isScrubbing = false;
					this.#document.commitInteraction("clipTime");
				}
			});
		}
		track.addEventListener("keydown", (keyboardEvent) => {
			const step = { ArrowLeft: -1 / 30, ArrowRight: 1 / 30, Home: -1000000, End: 1000000 }[keyboardEvent.key];
			if (step !== undefined && this.#readAnimation() !== null) {
				keyboardEvent.preventDefault();
				keyboardEvent.stopPropagation();
				seek(this.#readSceneObject(this.#targetName).getAnimationTime() % this.#readDuration() + step);
				this.#document.commitInteraction("clipTime");
			}
		});
	}
}
