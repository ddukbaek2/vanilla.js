//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import workerText from "./lightbake.worker.js"; // 글 그대로. (build.mjs)
import bakerText from "./lightbaker.wasm"; // base64. (build.mjs)


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const WORKER_LIMIT = 16;
const DEFAULT_MEMORY_GIGABYTES = 4; // 기계의 메모리를 알려 주지 않는 브라우저.
const MEMORY_SHARE = 0.25; // 워커 모두가 쓸 메모리의 몫.
const TEXEL_BYTE_LENGTH = 20; // 한 장을 펼칠 때 워커마다 텍셀 하나에 드는 바이트. (넉넉히)
const FILTER_SAMPLE_COUNT = 15; // 텍셀 하나를 거르는 일이 표본 몇 개의 일과 비슷한지. (진행률의 무게)
const FILTER_ROW_LIST = [16, 128]; // 거르기를 나누는 줄 수의 하한과 상한.
const PROBE_CHUNK_SAMPLE_COUNT = 65536;
let modulePromise = null;


//==============================================================================
// 굽기가 막힌 까닭.
//==============================================================================
export class LightBakeError extends System.Error {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { string } message - 도구의 글.
	 * @param { string } fileName - 읽다가 막힌 파일. (파일 때문이 아니면 "")
	 */
	constructor(message, fileName) {
		super(message);
		this.name = "LightBakeError";
		this.fileName = fileName;
	}
}


//==============================================================================
// 워커 하나. (부르면 차례대로 하고 낸 바이트를 돌려준다)
//==============================================================================
class LightBakeWorker {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Worker } */ #worker;
	/** @private @type { Map<number, object> } */ #pendingTable; // 부름의 번호 → { resolve, reject }.
	/** @private @type { number } */ #nextId;
	/** @private @type { number } */ #memoryByteLength;

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor(address) {
		this.#pendingTable = new System.Map();
		this.#nextId = 0;
		this.#memoryByteLength = 0;
		this.#worker = new System.Worker(address);
		this.#worker.onmessage = ({ data }) => {
			const { resolve, reject } = this.#pendingTable.get(data.id);
			this.#pendingTable.delete(data.id);
			if (data.errorText === undefined) {
				this.#memoryByteLength = data.memoryByteLength !== undefined ? data.memoryByteLength : 0;
				resolve(data.output);
				return;
			}
			const { file, text } = data.hasDetail ? System.JSON.parse(data.errorText) : { file: "", text: data.errorText };
			reject(new LightBakeError(text, file));
		};
		this.#worker.onerror = (event) => {
			event.preventDefault();
			this.#pendingTable.forEach(({ reject }) => reject(new LightBakeError(event.message !== undefined ? event.message : "Worker", "")));
			this.#pendingTable.clear();
		};
	}

	#post(message, transferList) {
		const id = this.#nextId++;
		return new System.Promise((resolve, reject) => {
			this.#pendingTable.set(id, { resolve: resolve, reject: reject });
			this.#worker.postMessage({ ...message, id: id }, transferList);
		});
	}

	open(module) {
		return this.#post({ module: module }, []);
	}

	//==============================================================================
	// 함수 부르기. (callMoved 는 바이트를 베끼지 않고 넘긴다, 넘긴 뒤에는 이쪽에서 쓸 수 없다)
	//==============================================================================
	call(name, numberList = [], byteList = []) {
		return this.#post({ name: name, byteList: byteList, numberList: numberList }, []);
	}

	callMoved(name, bytesMoved, numberList = []) {
		return this.#post({ name: name, byteList: [bytesMoved], numberList: numberList }, [bytesMoved.buffer]);
	}

	getMemoryByteLength() {
		return this.#memoryByteLength;
	}

	terminate() {
		this.#worker.terminate();
	}
}


//==============================================================================
// 라이트맵 굽기 하나. (러스트의 굽는 도구를 wasm 으로 지은 것을 워커 여럿이 나눠 돈다)
// - 워커마다 wasm 인스턴스를 따로 두고 같은 자료로 시작한다. SharedArrayBuffer 를 쓰지 않아 서버의 헤더도 file:// 도 가리지 않는다.
// - 첫 워커가 결과를 모아 마무리한다. 나누는 꼴과 워커 수는 결과에 영향을 주지 않는다. (명령줄 도구와 바이트까지 같다)
//==============================================================================
export class LightBakeJob {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #sceneText;
	/** @private @type { Map<string, Uint8Array> } */ #fileTable;
	/** @private @type { Function } */ #changed;
	/** @private @type { number | null } */ #workerCount; // 정해 준 워커 수. (null 이면 기계에 맞춘다)
	/** @private @type { Array<LightBakeWorker> } */ #workerList;
	/** @private @type { string } */ #workerAddress;
	/** @private @type { Function } */ #cancelled; // 기다리는 run 을 null 로 끝낸다.
	/** @private @type { boolean } */ #isCancelled;
	/** @private @type { number } */ #doneWork;
	/** @private @type { number } */ #totalWork;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { string } sceneText - LightBakeScene.toJsonText 의 글.
	 * @param { Map<string, Uint8Array> } fileTable - 글이 부르는 파일. (적힌 이름 → 바이트)
	 * @param { Function } changed - 진행이 바뀌면 부른다.
	 * @param { number | null } [workerCount] - 워커 수. (주지 않으면 기계의 코어와 메모리에 맞춘다)
	 */
	constructor(sceneText, fileTable, changed, workerCount = null) {
		this.#sceneText = sceneText;
		this.#fileTable = fileTable;
		this.#changed = changed;
		this.#workerCount = workerCount;
		this.#workerList = [];
		this.#workerAddress = "";
		this.#cancelled = () => {};
		this.#isCancelled = false;
		this.#doneWork = 0;
		this.#totalWork = 1;
	}

	//==============================================================================
	// 글이 부르는 파일의 이름들.
	//==============================================================================
	static readFileNames(description) {
		const nameList = [description.environment !== null && description.environment !== undefined ? description.environment.file : undefined, ...description.meshes.map((mesh) => mesh.file), ...description.materials.flatMap((material) => [material.baseColorTexture, material.emissiveTexture])];
		return System.Array.from(new System.Set(nameList.filter((name) => name !== undefined)));
	}

	getProgress() {
		return this.#doneWork / this.#totalWork;
	}

	//==============================================================================
	// 굽기.
	//==============================================================================
	/**
	 * @returns { Promise<{ fileList: Array<{ name: string, bytes: Uint8Array }>, lightmapCount: number, probeCount: number, hasOverlap: boolean } | null> } 구운 폴더의 파일들. (hasOverlap 은 파일의 두 번째 UV 가 겹친 모형이 있는 것, 멈췄으면 null, 막히면 LightBakeError 를 던진다)
	 */
	async run() {
		try {
			return await System.Promise.race([this.#bake(), new System.Promise((resolve) => {
				this.#cancelled = () => resolve(null);
			})]);
		}
		finally {
			this.#terminate();
		}
	}

	cancel() {
		this.#isCancelled = true;
		this.#terminate();
		this.#cancelled();
	}

	#terminate() {
		this.#workerList.forEach((worker) => worker.terminate());
		this.#workerList = [];
		System.URL.revokeObjectURL(this.#workerAddress);
	}

	async #openWorker(module, sceneBytes) {
		const worker = new LightBakeWorker(this.#workerAddress);
		this.#workerList.push(worker);
		await worker.open(module);
		for (const [name, bytes] of this.#fileTable) {
			await worker.call("add_file", [], [new System.TextEncoder().encode(name), bytes]);
		}
		return System.JSON.parse(new System.TextDecoder().decode(await worker.call("start", [], [sceneBytes])));
	}

	//==============================================================================
	// 하나를 더 띄워도 될 워커 수. (첫 워커가 준비한 뒤의 메모리로 셈한다, 큰 모형과 그림은 워커마다 한 벌씩 든다)
	//==============================================================================
	#readWorkerCount(firstWorker, sizeList) {
		if (this.#workerCount !== null) {
			return this.#workerCount;
		}
		const coreCount = System.Number.isFinite(System.navigator.hardwareConcurrency) ? System.navigator.hardwareConcurrency : 2;
		const memoryGigabytes = System.navigator.deviceMemory !== undefined ? System.navigator.deviceMemory : DEFAULT_MEMORY_GIGABYTES;
		const byteLength = firstWorker.getMemoryByteLength() + System.Math.max(0, ...sizeList) ** 2 * TEXEL_BYTE_LENGTH;
		const fittedCount = System.Math.floor(memoryGigabytes * 2 ** 30 * MEMORY_SHARE / byteLength);
		return System.Math.max(1, System.Math.min(coreCount - 1, fittedCount, WORKER_LIMIT)); // 코어 하나는 화면의 몫이다.
	}

	//==============================================================================
	// 일을 나눠 하기. (손이 빈 워커가 다음 것을 가져간다)
	//==============================================================================
	async #runParallel(workerList, workList, work) {
		let nextIndex = 0;
		await System.Promise.all(workerList.map(async (worker) => {
			while (nextIndex < workList.length && !this.#isCancelled) {
				await work(worker, workList[nextIndex++]);
			}
		}));
	}

	#addWork(amount) {
		this.#doneWork += amount;
		this.#changed();
	}

	async #bake() {
		if (modulePromise === null) {
			modulePromise = System.WebAssembly.compile(System.Uint8Array.from(System.atob(bakerText), (character) => character.charCodeAt(0)));
		}
		const module = await modulePromise;
		if (this.#isCancelled) {
			return null;
		}
		this.#workerAddress = System.URL.createObjectURL(new System.Blob([workerText], { type: "text/javascript" }));
		const sceneBytes = new System.TextEncoder().encode(this.#sceneText);
		const { sizes, probeCount, sampleCount, probeSampleCount, isDenoised } = await this.#openWorker(module, sceneBytes);
		const [collector] = this.#workerList;
		const restCount = this.#readWorkerCount(collector, sizes) - 1;
		await System.Promise.all(System.Array.from({ length: this.#isCancelled ? 0 : restCount }, () => this.#openWorker(module, sceneBytes)));
		const texelWork = sampleCount + (isDenoised ? FILTER_SAMPLE_COUNT : 0);
		this.#totalWork = System.Math.max(1, sizes.reduce((total, size) => total + size * size * texelWork, 0) + probeCount * probeSampleCount);
		for (let atlasIndex = 0; atlasIndex < sizes.length; ++atlasIndex) {
			await this.#bakeAtlas(collector, atlasIndex, sizes[atlasIndex], sampleCount, isDenoised);
		}
		const probeStep = System.Math.max(1, System.Math.floor(PROBE_CHUNK_SAMPLE_COUNT / probeSampleCount));
		const probeWorkList = System.Array.from({ length: System.Math.ceil(probeCount / probeStep) }, (_, index) => [index * probeStep, System.Math.min((index + 1) * probeStep, probeCount)]);
		await this.#runParallel(this.#workerList, probeWorkList, async (worker, [first, end]) => {
			await collector.callMoved("put_probes", await worker.call("bake_probes", [first, end]));
			this.#addWork((end - first) * probeSampleCount);
		});
		return { ...readResult(await collector.call("finish")), lightmapCount: sizes.length, probeCount: probeCount };
	}

	//==============================================================================
	// 한 장 굽기. (텍셀, 거르기, 마무리)
	//==============================================================================
	async #bakeAtlas(collector, atlasIndex, size, sampleCount, isDenoised) {
		const workerList = this.#workerList;
		const [endBytes] = await System.Promise.all(workerList.map((worker) => worker.call("open_atlas", [atlasIndex])));
		const endList = System.Array.from(new System.Uint32Array(endBytes.buffer));
		await this.#runParallel(workerList, endList.map((end, index) => [index > 0 ? endList[index - 1] : 0, end]), async (worker, [first, end]) => {
			await collector.callMoved("put_texels", await worker.call("bake_texels", [first, end]));
			this.#addWork((end - first) * sampleCount);
		});
		if (isDenoised) {
			// 모으는 워커는 줄을 떼어 주느라 거르지 않는다. (혼자면 혼자 한다)
			const filterList = workerList.length > 1 ? workerList.slice(1) : workerList;
			const rowCount = System.Math.min(System.Math.max(System.Math.ceil(size / (filterList.length * 2)), FILTER_ROW_LIST[0]), FILTER_ROW_LIST[1]);
			const rowWorkList = System.Array.from({ length: System.Math.ceil(size / rowCount) }, (_, index) => [index * rowCount, System.Math.min((index + 1) * rowCount, size)]);
			await this.#runParallel(filterList, rowWorkList, async (worker, [first, end]) => {
				const rows = await collector.call("read_rows", [first, end]);
				await collector.callMoved("put_filtered", await worker.callMoved("filter_rows", rows, [first, end]));
				this.#addWork((end - first) * size * FILTER_SAMPLE_COUNT);
			});
		}
		await collector.call("close_atlas");
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 마무리가 낸 바이트를 파일로 나누기. ([목록의 길이][목록 JSON][파일들])
//==============================================================================
function readResult(output) {
	const headerLength = new System.DataView(output.buffer).getUint32(0, true);
	const { files, overlapCount } = System.JSON.parse(new System.TextDecoder().decode(output.subarray(4, 4 + headerLength)));
	let position = 4 + headerLength;
	const fileList = files.map(({ name, byteLength }) => {
		const bytes = output.slice(position, position + byteLength);
		position += byteLength;
		return { name: name, bytes: bytes };
	});
	return { fileList: fileList, hasOverlap: overlapCount > 0 };
}
