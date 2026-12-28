//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Scene3D } from "../../src/graphics3d/scene3d.js";
import { joinScenePath, parseSceneText, SceneSection3D, writeSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { readDifference, readFileTable, readList, SceneLayout, stripMissingModel, stripMissingSections, stripMissingTextures, writeValue } from "./scenedata.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const VIEW_CAMERA_NAME = "__editorView"; // 도구가 둘러보는 카메라. (엔진의 씬에만 두고 저장하는 글에는 넣지 않는다)
const FOLLOWED_UNLIT_NAME = "__editorUnlit"; // 빛 없이 보기에서 재질을 적지 않은 모델이 쓰는 재질.
const KEEPER_NAME = "__editorKeeper"; // 물체의 이름을 바꾸는 동안 모델 파일을 쥐는 물체.
const HISTORY_LIMIT = 300;

export const ViewMode = System.Object.freeze({
	shaded: "shaded",
	unlit: "unlit",
	normal: "normal",
	wireframe: "wireframe",
});


//==============================================================================
// 고치고 있는 씬. (문서 하나와 그것을 그리는 Scene3D, 되돌리기, 고른 것, 파일)
// - 문서(data)가 하나뿐인 원본이다. 고치기는 모두 새 문서를 지어 change 에 주고, 엔진의 Scene3D 에는 앞 문서와 다른 칸만 공개 API 로 옮긴다.
//   그래서 되돌리기, 이름 바꾸기, 차례 바꾸기처럼 Scene3D 에 바로 없는 고치기도 한 길로 된다.
// - 없는 파일은 엔진에 옮길 때만 뺀다. 문서에는 남아 있어, 파일을 주면 그 자리에 나타나고 저장한 글도 그대로다.
// - 끄는 동안은 beginInteraction 뒤에 preview 로 바꾸고, 놓을 때 commitInteraction 으로 되돌리기 한 칸을 남긴다.
//==============================================================================
export class SceneDocument {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Scene3D | null } */ #scene;
	/** @private @type { object } */ #data;
	/** @private @type { object } */ #originalData; // 열 때의 문서. (값마다 처음 값으로 되돌릴 때)
	/** @private @type { object } */ #appliedData; // 엔진에 옮긴 문서.
	/** @private @type { SceneLayout } */ #layout;
	/** @private @type { object | null } */ #source; // { key, name, readFile }.
	/** @private @type { Map<string, Uint8Array> } */ #fileTable; // 경로 → 바이트. (씬을 바꿔도 남는 애셋)
	/** @private @type { Set<string> } */ #missingFileSet;
	/** @private @type { Set<string> } */ #linkedFileSet; // 씬 문서에는 없지만 모델이 가리켜 읽은 파일. (FBX 의 바깥 텍스처)
	/** @private @type { Array<object> } */ #history; // { label, before, after, selectionBefore, selectionAfter, isView, mergeKey }.
	/** @private @type { number } */ #historyIndex;
	/** @private @type { number } */ #savedIndex; // 저장한 때의 자리. (그 자리로 돌아올 수 없으면 -1)
	/** @private @type { object | null } */ #interaction; // 끄는 동안의 시작. ({ data, selection })
	/** @private @type { Array<string> } */ #selection; // 고른 것의 번호표. ("object:이름", 마지막이 기준)
	/** @private @type { string } */ #viewMode;
	/** @private @type { WeakMap<object, object> } */ #projectionCache;
	/** @private @type { number } */ #frozenCount; // 0 보다 크면 그리지 않고 앞 화면을 둔다. (물체의 이름을 바꾸는 동안)
	/** @private @type { Function } */ #changedEvent; // (이유) => void. ("open", "data", "selection", "files")
	/** @private @type { Function } */ #errorEvent; // (오류) => void.
	/** @private @type { number } */ #openSerial;
	/** @private @type { Promise<void> } */ #idlePromise;

	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 렌더링 컨텍스트.
	 * @param { Function } changedEvent - 바뀐 뒤 부를 함수.
	 * @param { Function } errorEvent - 읽지 못했을 때 부를 함수.
	 */
	constructor(webGL2RenderingContext, changedEvent, errorEvent) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#scene = null;
		this.#data = { kind: "scene3d", version: 1 };
		this.#originalData = this.#data;
		this.#appliedData = this.#data;
		this.#layout = new SceneLayout();
		this.#source = null;
		this.#fileTable = new System.Map();
		this.#missingFileSet = new System.Set();
		this.#linkedFileSet = new System.Set();
		this.#history = [];
		this.#historyIndex = 0;
		this.#savedIndex = 0;
		this.#interaction = null;
		this.#selection = [];
		this.#viewMode = ViewMode.shaded;
		this.#projectionCache = new System.WeakMap();
		this.#frozenCount = 0;
		this.#changedEvent = changedEvent;
		this.#errorEvent = errorEvent;
		this.#openSerial = 0;
		this.#idlePromise = System.Promise.resolve();
	}

	//==============================================================================
	// 열기. (파일을 다 읽은 뒤 바꾼다, 없는 파일은 적어 두고 그것 없이 연다)
	//==============================================================================
	/**
	 * @param { object } source - { key, name, jsonText, readFile (async (경로) → Uint8Array | null) }.
	 * @param { boolean } [isStrict] - 파일이 하나라도 없으면 던질지. (고정 화면)
	 * @returns { Promise<boolean> } 이 씬으로 바뀌었으면 true. (여는 사이 다른 씬을 열었으면 false)
	 */
	async open(source, isStrict = false) {
		this.#openSerial += 1;
		const serial = this.#openSerial;
		const data = parseSceneText(source.jsonText);
		const missingFileSet = new System.Set();
		const fileTable = new System.Map(this.#fileTable);
		await System.Promise.all(System.Array.from(readFileTable(data).keys(), async (path) => {
			let bytes = null;
			try {
				bytes = await source.readFile(path);
			}
			catch (error) {
				if (isStrict) {
					throw error;
				}
			}
			if (bytes !== null) {
				fileTable.set(path, bytes);
			}
			else if (!fileTable.has(path)) {
				missingFileSet.add(path);
			}
		}));
		if (serial !== this.#openSerial) {
			return false;
		}
		const projectedData = this.#projectData(data, missingFileSet, new System.WeakMap());
		const linkedFileSet = new System.Set();
		const scene = await Scene3D.createFromFiles(this.#webGL2RenderingContext, writeSceneText(projectedData), async (path) => {
			// 문서에 적힌 파일은 모두 담아 두었으니, 없는 것은 모델이 가리키는 텍스처다.
			const heldBytes = fileTable.get(path);
			const bytes = heldBytes !== undefined ? heldBytes : await source.readFile(path);
			if (bytes === null) {
				throw new System.Error(path);
			}
			if (heldBytes === undefined) {
				fileTable.set(path, bytes);
				linkedFileSet.add(path);
			}
			return bytes;
		});
		if (serial !== this.#openSerial) {
			scene.destroy();
			return false;
		}
		const previousScene = this.#scene;
		this.#scene = scene;
		if (previousScene !== null) {
			previousScene.destroy();
		}
		this.#source = source;
		this.#data = data;
		this.#originalData = data;
		this.#appliedData = projectedData;
		this.#fileTable = fileTable;
		this.#missingFileSet = missingFileSet;
		this.#linkedFileSet = linkedFileSet;
		this.#projectionCache = new System.WeakMap();
		this.#history = [];
		this.#historyIndex = 0;
		this.#savedIndex = 0;
		this.#interaction = null;
		this.#selection = [];
		this.#layout.setData(data);
		this.#synchronize();
		this.#changedEvent("open");
		return true;
	}

	getScene() {
		return this.#scene;
	}

	getData() {
		return this.#data;
	}

	getOriginalData() {
		return this.#originalData;
	}

	getLayout() {
		return this.#layout;
	}

	getSource() {
		return this.#source;
	}

	setSource(source) {
		this.#source = source;
	}

	getMissingFileList() {
		return System.Array.from(this.#missingFileSet);
	}

	getLinkedFileList() {
		return System.Array.from(this.#linkedFileSet);
	}

	//==============================================================================
	// 모델에서 다 읽지 못한 것. (경로 → 알릴 글의 목록)
	//==============================================================================
	readModelWarnings() {
		const warningTable = new System.Map();
		for (const object of readList(this.#data, "objects")) {
			const sceneObject = object.model !== undefined && !warningTable.has(object.model) ? this.#scene.findObject(object.name) : null;
			if (sceneObject !== null && sceneObject.getModelWarningList().length > 0) {
				warningTable.set(object.model, sceneObject.getModelWarningList());
			}
		}
		return warningTable;
	}

	isFrozen() {
		return this.#frozenCount > 0;
	}

	//==============================================================================
	// 저장할 글. (돌아가는 클립은 지금 시각까지, 도구의 카메라는 들지 않는다)
	//==============================================================================
	toText() {
		let data = this.#data;
		for (const object of readList(data, "objects")) {
			const sceneObject = object.animation !== undefined && this.#scene !== null ? this.#scene.findObject(object.name) : null;
			if (sceneObject === null) {
				continue;
			}
			const time = sceneObject.getAnimationTime();
			if (time !== (object.animation.time !== undefined ? object.animation.time : 0)) {
				data = writeValue(data, ["objects", { name: object.name }, "animation", "time"], time);
			}
		}
		return writeSceneText(data);
	}

	//==============================================================================
	// 고치기. (되돌리기 한 칸, 같은 mergeKey 로 이어 고치면 앞 칸에 합친다)
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { object } nextData - 고친 문서.
	 * @param { object } [options] - { selection, isView (보는 카메라를 옮긴 것이라 저장하라고 묻지 않는다), mergeKey }.
	 */
	change(label, nextData, options = {}) {
		if (this.#interaction !== null) {
			this.commitInteraction(label);
		}
		const selection = options.selection !== undefined ? options.selection : this.#selection;
		if (nextData === this.#data) {
			if (options.selection !== undefined) {
				this.setSelection(selection);
			}
			return;
		}
		this.#pushHistory({ label: label, before: this.#data, after: nextData, selectionBefore: this.#selection, selectionAfter: selection, isView: options.isView === true, mergeKey: options.mergeKey !== undefined ? options.mergeKey : null });
		this.#selection = selection;
		this.#setData(nextData);
	}

	#pushHistory(entry) {
		if (this.#savedIndex > this.#historyIndex) {
			this.#savedIndex = -1;
		}
		this.#history.length = this.#historyIndex;
		const lastEntry = this.#historyIndex > 0 ? this.#history[this.#historyIndex - 1] : null;
		if (lastEntry !== null && entry.mergeKey !== null && lastEntry.mergeKey === entry.mergeKey && this.#savedIndex !== this.#historyIndex) {
			lastEntry.after = entry.after;
			lastEntry.selectionAfter = entry.selectionAfter;
			return;
		}
		this.#history.push(entry);
		if (this.#history.length > HISTORY_LIMIT) {
			this.#history.shift();
			this.#savedIndex = this.#savedIndex > 0 ? this.#savedIndex - 1 : -1;
		}
		this.#historyIndex = this.#history.length;
	}

	//==============================================================================
	// 끄는 동안의 고치기.
	//==============================================================================
	beginInteraction() {
		if (this.#interaction === null) {
			this.#interaction = { data: this.#data, selection: this.#selection };
		}
	}

	isInteracting() {
		return this.#interaction !== null;
	}

	preview(nextData, selection = this.#selection) {
		this.#selection = selection;
		if (nextData !== this.#data) {
			this.#setData(nextData);
		}
	}

	commitInteraction(label) {
		const interaction = this.#interaction;
		this.#interaction = null;
		if (interaction === null || interaction.data === this.#data) {
			return;
		}
		this.#pushHistory({ label: label, before: interaction.data, after: this.#data, selectionBefore: interaction.selection, selectionAfter: this.#selection, isView: false, mergeKey: null });
		this.#changedEvent("data");
	}

	cancelInteraction() {
		const interaction = this.#interaction;
		this.#interaction = null;
		if (interaction !== null) {
			this.#selection = interaction.selection;
			this.#setData(interaction.data);
		}
	}

	//==============================================================================
	// 되돌리기와 다시 하기.
	//==============================================================================
	canUndo() {
		return this.#historyIndex > 0;
	}

	canRedo() {
		return this.#historyIndex < this.#history.length;
	}

	getUndoLabel() {
		return this.canUndo() ? this.#history[this.#historyIndex - 1].label : "";
	}

	getRedoLabel() {
		return this.canRedo() ? this.#history[this.#historyIndex].label : "";
	}

	undo() {
		if (this.#interaction !== null) {
			this.cancelInteraction();
			return;
		}
		if (!this.canUndo()) {
			return;
		}
		this.#historyIndex -= 1;
		const entry = this.#history[this.#historyIndex];
		this.#selection = entry.selectionBefore;
		this.#setData(entry.before);
	}

	redo() {
		if (this.#interaction !== null || !this.canRedo()) {
			return;
		}
		const entry = this.#history[this.#historyIndex];
		this.#historyIndex += 1;
		this.#selection = entry.selectionAfter;
		this.#setData(entry.after);
	}

	//==============================================================================
	// 저장하지 않은 고치기가 있는지. (보는 카메라만 옮긴 것은 치지 않는다)
	//==============================================================================
	isDirty() {
		if (this.#savedIndex < 0) {
			return true;
		}
		const [start, end] = this.#savedIndex < this.#historyIndex ? [this.#savedIndex, this.#historyIndex] : [this.#historyIndex, this.#savedIndex];
		return this.#history.slice(start, end).some((entry) => !entry.isView);
	}

	markSaved() {
		this.#savedIndex = this.#historyIndex;
		this.#changedEvent("data");
	}

	//==============================================================================
	// 여는 일의 한 부분으로 고치기. (되돌리기에 남지 않고, 열 때의 값이 된다)
	//==============================================================================
	amend(nextData) {
		this.#originalData = nextData;
		this.#setData(nextData);
	}

	//==============================================================================
	// 고른 것. (번호표: object:이름, camera:이름, light:번호, probe:번호, material:이름)
	//==============================================================================
	getSelection() {
		return this.#selection;
	}

	setSelection(selection) {
		if (selection.length === this.#selection.length && selection.every((id, index) => id === this.#selection[index])) {
			return;
		}
		this.#selection = selection;
		this.#changedEvent("selection");
	}

	getSelectedObjectNameList() {
		return this.#selection.filter((id) => id.startsWith("object:")).map((id) => id.slice(7));
	}

	//==============================================================================
	// 애셋 파일 더하기. (같은 이름의 다른 파일이면 번호를 붙인다)
	//==============================================================================
	/**
	 * @param { string } path - 바라는 경로.
	 * @param { Uint8Array } bytes - 바이트.
	 * @returns { string } 담은 경로.
	 */
	addFile(path, bytes) {
		const key = joinScenePath("", path);
		const dotIndex = key.lastIndexOf(".");
		let madeKey = key;
		for (let number = 2; this.#fileTable.has(madeKey) && !isSameBytes(this.#fileTable.get(madeKey), bytes); ++number) {
			madeKey = `${key.slice(0, dotIndex)} ${number}${key.slice(dotIndex)}`;
		}
		this.setFile(madeKey, bytes);
		return madeKey;
	}

	setFile(path, bytes) {
		this.#fileTable.set(path, bytes);
		if (this.#missingFileSet.delete(path)) {
			this.#projectionCache = new System.WeakMap();
			this.#synchronize();
		}
		this.#changedEvent("files");
	}

	//==============================================================================
	// 모델 다시 읽기. (모델이 찾던 텍스처를 뒤늦게 받았을 때)
	//==============================================================================
	reloadModel(path) {
		this.#scene.setFileBytes(path, this.getFileBytes(path));
		for (const isMissing of [true, false]) {
			if (isMissing) {
				this.#missingFileSet.add(path);
			}
			else {
				this.#missingFileSet.delete(path);
			}
			this.#projectionCache = new System.WeakMap();
			this.#synchronize();
		}
	}

	getFileBytes(path) {
		const bytes = this.#fileTable.get(joinScenePath("", path));
		return bytes !== undefined ? bytes : null;
	}

	getFilePathList() {
		return System.Array.from(this.#fileTable.keys());
	}

	//==============================================================================
	// 보기 방식. (문서는 그대로 두고 엔진에 옮길 때만 바꾼다)
	//==============================================================================
	getViewMode() {
		return this.#viewMode;
	}

	setViewMode(viewMode) {
		if (viewMode === this.#viewMode) {
			return;
		}
		this.#viewMode = viewMode;
		this.#projectionCache = new System.WeakMap();
		this.#synchronize();
	}

	//==============================================================================
	// 그릴 카메라 정하기. (settings 가 null 이면 문서의 카메라 name 으로 본다)
	//==============================================================================
	setDrawCamera(name, settings) {
		if (settings !== null) {
			this.#scene.setCameraSettings(VIEW_CAMERA_NAME, settings);
			this.#scene.setActiveCamera(VIEW_CAMERA_NAME);
		}
		else {
			const nameList = this.#scene.getCameraNameList();
			if (nameList.includes(VIEW_CAMERA_NAME)) {
				this.#scene.removeCamera(VIEW_CAMERA_NAME);
			}
			if (name !== null && nameList.includes(name) && this.#scene.getActiveCameraName() !== name) {
				this.#scene.setActiveCamera(name);
			}
		}
	}

	//==============================================================================
	// 맡긴 읽기가 다 끝날 때까지.
	//==============================================================================
	async waitUntilIdle() {
		let promise = null;
		while (promise !== this.#idlePromise) {
			promise = this.#idlePromise;
			await promise;
		}
	}

	#setData(nextData) {
		this.#data = nextData;
		this.#layout.setData(nextData);
		this.#synchronize();
		this.#changedEvent("data");
	}

	//==============================================================================
	// 엔진에 줄 문서. (없는 파일을 빼고 보기 방식에 맞춘다, 바꿀 것이 없는 물체는 같은 객체 그대로)
	//==============================================================================
	#projectData(data, missingFileSet, cache) {
		const isUnlit = this.#viewMode === ViewMode.unlit;
		if (missingFileSet.size === 0 && !isUnlit) {
			return data;
		}
		const project = (item, convert) => {
			let projected = cache.get(item);
			if (projected === undefined) {
				projected = convert(item);
				cache.set(item, projected);
			}
			return projected;
		};
		const projectObject = (object) => {
			const stripped = stripMissingModel(object, missingFileSet);
			return isUnlit && stripped.model !== undefined && stripped.material === undefined ? { ...stripped, material: FOLLOWED_UNLIT_NAME } : stripped;
		};
		const projectMaterial = (material) => {
			const stripped = stripMissingTextures(material, missingFileSet);
			return isUnlit ? createUnlitMaterial(stripped) : stripped;
		};
		let result = stripMissingSections(data, missingFileSet);
		result = { ...result, objects: readList(data, "objects").map((object) => project(object, projectObject)), materials: readList(data, "materials").map((material) => project(material, projectMaterial)) };
		if (isUnlit) {
			result.materials.push({ name: FOLLOWED_UNLIT_NAME, type: "unlit", isMaterialFollowed: true });
			result.postProcess = { sampleCount: 4, depthBits: 24, toneMapping: "linear", bloom: { isEnabled: false }, fxaa: { isEnabled: true } };
			delete result.shadow;
			delete result.fog;
			delete result.screenOutline;
		}
		return result;
	}

	//==============================================================================
	// 문서를 엔진에 옮기기. (앞에 옮긴 것과 다른 칸만)
	//==============================================================================
	#synchronize() {
		const scene = this.#scene;
		if (scene === null) {
			return;
		}
		const from = this.#appliedData;
		const to = this.#projectData(this.#data, this.#missingFileSet, this.#projectionCache);
		if (from === to) {
			return;
		}
		this.#appliedData = to;
		const failedData = this.#data;
		const promiseList = [];
		try {
			this.#applySections(scene, from, to, promiseList);
			this.#applyCameras(scene, from, to);
			this.#applyMaterials(scene, from, to, promiseList);
			this.#applyObjects(scene, from, to, promiseList);
			this.#removeMaterials(scene, from, to);
		}
		catch (error) {
			promiseList.push(System.Promise.reject(error));
		}
		if (promiseList.length === 0) {
			return;
		}
		const appliedModelTable = new System.Map(from.objects !== to.objects ? readList(from, "objects").map((object) => [object.name, object.model]) : []);
		const isModelChanged = from.objects !== to.objects && readList(to, "objects").some((object) => object.model !== undefined && appliedModelTable.get(object.name) !== object.model);
		const settledPromise = System.Promise.allSettled(promiseList).then((resultList) => {
			if (isModelChanged && scene === this.#scene) {
				this.#changedEvent("model"); // 모델을 다 읽어 클립과 치수를 알 수 있다.
			}
			const failure = resultList.find((result) => result.status === "rejected");
			if (failure !== undefined && scene === this.#scene) {
				this.#recover(failure.reason, failedData);
			}
		});
		this.#idlePromise = System.Promise.all([this.#idlePromise, settledPromise]).then(() => {});
	}

	#applySections(scene, from, to, promiseList) {
		if (from.name !== to.name) {
			scene.setName(to.name !== undefined ? to.name : "");
		}
		for (const section of System.Object.values(SceneSection3D)) {
			if (from[section] === to[section]) {
				continue;
			}
			if (to[section] === undefined || to[section] === null) {
				promiseList.push(scene.setSettings(section, null));
				continue;
			}
			const isRecord = typeof to[section] === "object" && !System.Array.isArray(to[section]);
			const difference = isRecord ? readDifference(from[section], to[section]) : to[section];
			if (difference !== null || from[section] === undefined || from[section] === null) {
				promiseList.push(scene.setSettings(section, difference !== null ? difference : {}));
			}
		}
	}

	#applyCameras(scene, from, to) {
		if (from.cameras === to.cameras) {
			return;
		}
		const fromTable = new System.Map(readList(from, "cameras").map((camera) => [camera.name, camera]));
		const toNameSet = new System.Set(readList(to, "cameras").map((camera) => camera.name));
		for (const name of fromTable.keys()) {
			if (!toNameSet.has(name)) {
				scene.removeCamera(name);
			}
		}
		for (const camera of readList(to, "cameras")) {
			const difference = readDifference(fromTable.get(camera.name), camera);
			if (difference !== null) {
				scene.setCameraSettings(camera.name, difference);
			}
		}
	}

	#applyMaterials(scene, from, to, promiseList) {
		if (from.materials === to.materials) {
			return;
		}
		const fromTable = new System.Map(readList(from, "materials").map((material) => [material.name, material]));
		for (const material of readList(to, "materials")) {
			const difference = readDifference(fromTable.get(material.name), material);
			if (difference !== null) {
				promiseList.push(scene.setMaterialSettings(material.name, difference));
			}
		}
	}

	#removeMaterials(scene, from, to) {
		if (from.materials === to.materials) {
			return;
		}
		const toNameSet = new System.Set(readList(to, "materials").map((material) => material.name));
		for (const material of readList(from, "materials")) {
			if (!toNameSet.has(material.name)) {
				scene.removeMaterial(material.name);
			}
		}
	}

	//==============================================================================
	// 물체 옮기기. (이름으로 견줘 뺀 것, 더한 것, 바뀐 것만)
	// - 이름을 바꾸면 Scene3D 에는 빼고 다시 더하는 일이다. 그동안 모델 파일은 숨은 물체가 쥐어 다시 읽지 않고, 화면은 앞의 것을 둔다.
	// - 엔진 쪽의 물체 차례는 맞추지 않는다. 저장하는 글의 차례는 문서의 것이고, 화면은 깊이로 가려 차례를 타지 않는다.
	//==============================================================================
	#applyObjects(scene, from, to, promiseList) {
		const fromList = readList(from, "objects");
		const toList = readList(to, "objects");
		if (fromList === toList) {
			return;
		}
		const toNameSet = new System.Set(toList.map((object) => object.name));
		const removedNameSet = new System.Set(fromList.filter((object) => !toNameSet.has(object.name)).map((object) => object.name));
		const appliedTable = new System.Map(fromList.filter((object) => !removedNameSet.has(object.name)).map((object) => [object.name, object]));
		const addedList = toList.filter((object) => !appliedTable.has(object.name));
		const isReplaced = removedNameSet.size > 0 && addedList.length > 0;
		const keeperNameList = [];
		if (isReplaced) {
			for (const path of new System.Set(addedList.map((object) => object.model).filter((path) => path !== undefined))) {
				const keeperName = `${KEEPER_NAME} ${keeperNameList.length} ${path}`;
				keeperNameList.push(keeperName);
				scene.addObject({ name: keeperName, model: path, isVisible: false }).catch(() => {});
			}
		}
		// 떠나는 물체가 남는 물체의 부모면 먼저 떼어 낸다. (부모를 빼면 자식도 같이 빠진다)
		for (const [name, object] of appliedTable) {
			if (object.parent !== undefined && removedNameSet.has(object.parent)) {
				promiseList.push(scene.findObject(name).setSettings({ parent: null }));
				appliedTable.set(name, writeValue(object, ["parent"], undefined));
			}
		}
		for (const name of removedNameSet) {
			scene.removeObject(name);
		}
		const readyNameSet = new System.Set(appliedTable.keys());
		const lateParentList = [];
		for (const object of addedList) {
			const isParentReady = object.parent === undefined || readyNameSet.has(object.parent);
			if (!isParentReady) {
				lateParentList.push(object);
			}
			readyNameSet.add(object.name);
			promiseList.push(scene.addObject(isParentReady ? object : writeValue(object, ["parent"], undefined)));
		}
		for (const object of lateParentList) {
			promiseList.push(scene.findObject(object.name).setSettings({ parent: object.parent }));
		}
		const keptList = toList.filter((object) => appliedTable.has(object.name));
		this.#changeObjects(scene, keptList.map((object) => appliedTable.get(object.name)), keptList, promiseList);
		if (isReplaced) {
			this.#frozenCount += 1;
			System.Promise.allSettled(promiseList).then(() => {
				keeperNameList.forEach((name) => scene.removeObject(name));
				this.#frozenCount -= 1;
			});
		}
	}

	#changeObjects(scene, fromList, toList, promiseList) {
		const changeList = [];
		for (let index = 0; index < toList.length; ++index) {
			if (fromList[index] === toList[index]) {
				continue;
			}
			const difference = readDifference(fromList[index], toList[index]);
			if (difference !== null) {
				changeList.push({ sceneObject: scene.findObject(toList[index].name), from: fromList[index], difference: difference });
			}
		}
		// 부모를 여럿 바꿀 때는 모두 떼었다가 붙인다. (서로 바꾸는 사이에 돌고 도는 부모가 되지 않게)
		const parentChangeList = changeList.filter((change) => typeof change.difference.parent === "string" && change.from.parent !== undefined);
		if (parentChangeList.length > 1) {
			parentChangeList.forEach((change) => change.sceneObject.setSettings({ parent: null }));
		}
		for (const { sceneObject, from, difference } of changeList) {
			// 돌고 있는 클립의 시각은 고치기에 들지 않는다. (다른 것을 되돌릴 때 앞으로 뛰지 않게)
			const animation = difference.animation;
			if (animation !== undefined && animation !== null && from.animation !== undefined && animation.time === undefined && animation.clip === undefined) {
				animation.time = sceneObject.getAnimationTime();
			}
			promiseList.push(sceneObject.setSettings(difference));
		}
	}

	//==============================================================================
	// 옮기지 못한 고치기 물리기. (읽지 못하는 모델 같은 것, 엔진의 지금 상태에서 앞 문서로 맞춘다)
	//==============================================================================
	#recover(error, failedData) {
		const engineData = System.JSON.parse(this.#scene.toJsonText());
		engineData.cameras = readList(engineData, "cameras").filter((camera) => camera.name !== VIEW_CAMERA_NAME);
		this.#appliedData = engineData;
		const entry = this.#historyIndex > 0 ? this.#history[this.#historyIndex - 1] : null;
		if (this.#data === failedData && entry !== null && entry.after === failedData) {
			this.#history.length = this.#historyIndex - 1;
			this.#historyIndex -= 1;
			this.#selection = entry.selectionBefore;
			this.#setData(entry.before);
		}
		else if (this.#interaction !== null) {
			this.cancelInteraction();
		}
		this.#errorEvent(error);
	}

	destroy() {
		if (this.#scene !== null) {
			this.#scene.destroy();
			this.#scene = null;
		}
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 재질의 바탕색과 바탕 그림만 남긴 빛 없는 재질.
//==============================================================================
function createUnlitMaterial(material) {
	const result = { name: material.name, type: "unlit" };
	const tintColor = material.type === "toon" ? material.tintColor : undefined;
	const values = {
		isMaterialFollowed: material.isMaterialFollowed, baseColorTexture: material.baseColorTexture, cullMode: material.cullMode, alphaCutoff: material.alphaCutoff, blendMode: material.blendMode,
		baseColorFactor: tintColor !== undefined ? tintColor.slice(0, 3) : material.baseColorFactor,
		opacity: tintColor !== undefined ? tintColor[3] : material.opacity,
	};
	for (const name of System.Object.keys(values)) {
		if (values[name] !== undefined) {
			result[name] = values[name];
		}
	}
	return result;
}

function isSameBytes(bytes, other) {
	if (bytes === other) {
		return true;
	}
	if (bytes.length !== other.length) {
		return false;
	}
	for (let index = 0; index < bytes.length; ++index) {
		if (bytes[index] !== other[index]) {
			return false;
		}
	}
	return true;
}
