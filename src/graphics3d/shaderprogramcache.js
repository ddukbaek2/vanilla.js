//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { ShaderProgram } from "../core/graphic/shaderprogram.js";
import { IndirectMode } from "./shader.js";
import { insertPointLightList } from "./pointlightlist.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 미리 짓기가 한 걸음에 끝내는 프로그램 수. (끝내기의 유니폼 칸 읽기를 프레임에 나눈다)
 * @example
 * import { SHADER_PREWARM_FINISH_PER_STEP } from "./vanilla.js";
 * if (SHADER_PREWARM_FINISH_PER_STEP !== 3) {
 * 	throw new Error("finish per step " + SHADER_PREWARM_FINISH_PER_STEP);
 * }
 */
export const SHADER_PREWARM_FINISH_PER_STEP = 3;

/**
 * 미리 짓기 묶음이 프레임마다 쓰는 기본 시간 예산. (밀리초, ShaderProgramPrewarmGroup.update 의 기본값과 wait 가 프레임마다 쓰는 값)
 * @example
 * import { SHADER_PREWARM_TIME_BUDGET } from "./vanilla.js";
 * if (SHADER_PREWARM_TIME_BUDGET !== 4) {
 * 	throw new Error("time budget " + SHADER_PREWARM_TIME_BUDGET);
 * }
 */
export const SHADER_PREWARM_TIME_BUDGET = 4;


//==============================================================================
// 셰이더 프로그램 캐시. (렌더러 하나의 프로그램 짓기 바탕, three.js WebGLPrograms 와 getProgramCacheKey 꼴)
// - 열쇠: 재질(셰이더 조각) 번호, 인스턴스 꼴 번호, 셰이더 번호, 모서리 어둠, 모프, 패스, 알파 시험, 키워드 마스크, 간접광 길. (readProgramKey, 재질 번호가 맨 앞이라 재질을 지울 때 그 재질의 것만 고른다)
// - 비동기 짓기: KHR_parallel_shader_compile 이 있으면 컴파일만 맡겨 두고(맡긴 짓기), 끝났는지 물어 끝낸다. 렌더러는 그동안 모든 키워드를 켠 기본 변형(같은 화면)으로 그린다.
//   찍기 모드(엔진 isCaptureTimeStepFixed)는 맡기지 않고 그 자리에서 짓는다. (병렬 컴파일이 끝나는 때는 실제 시간이라 실행마다 화면이 달라진다)
// - 샘플러 한도(SHADER_MAXIMUM_SAMPLERS)를 넘어 알린 것을 열쇠마다 한 번만 알리게 기억한다.
// - 지은 프로그램을 패스마다 어떻게 묶어 쓰는지(툰의 몸, 바깥선, 깊이 셋과 그 변형)는 렌더러가 정한다.
//==============================================================================
/**
 * @class
 * @example <caption>툰 몸 변형 하나를 맡겨 짓고 끝내기</caption>
 * import { ShaderProgramCache, ShaderLibrary, ShaderPass } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const programCache = new ShaderProgramCache(webGL2RenderingContext);
 * const toonShader = ShaderLibrary.find("vanilla/toon");
 * const request = { shader: toonShader, pass: ShaderPass.forward, materialKeywordMask: toonShader.readMaterialKeywordMask(["shadow"]), sceneKeywordMask: -1 };
 * const key = ShaderProgramCache.readProgramKey(request);
 * programCache.setPendingBuild(key, programCache.startProgram(toonShader, request, true));
 * const shaderProgram = programCache.takePendingBuild(key);
 * shaderProgram.finishBuild();
 * if (programCache.hasPendingBuild(key)) {
 * 	throw new Error("pending build is left");
 * }
 * shaderProgram.destroy();
 */
export class ShaderProgramCache extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Map<string, Array<ShaderProgram | null> | ShaderProgram> } */ #pendingBuilds; // 컴파일을 맡긴 채 아직 끝내지 않은 프로그램. (열쇠 → 프로그램 하나나 패스 묶음 배열)
	/** @private @type { boolean } */ #isAsyncBuild; // 처음 보는 변형을 병렬 컴파일에 맡기고 그동안 기본 변형으로 그릴지.
	/** @private @type { Set<string> } */ #samplerLimitReports; // 샘플러 한도를 넘어 알린 것의 열쇠.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 프로그램을 지을 WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#pendingBuilds = new System.Map();
		this.#isAsyncBuild = true;
		this.#samplerLimitReports = new System.Set();
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 프로그램을 짓는 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 프로그램 열쇠. (재질 번호, 인스턴스 꼴 번호, 셰이더 번호 차례의 글, 같은 요청은 같은 열쇠)
	//==============================================================================
	/**
	 * @static
	 * @param { object } request - 열쇠를 지을 요청. (Shader.readProgramSources 의 요청에 셰이더를 더한 꼴)
	 * @param { Shader } request.shader - 셰이더.
	 * @param { MaterialBase | null } [request.material] - 재질. (기본 null, 번호 0)
	 * @param { object | null } [request.instanceLayout] - 인스턴스 꼴. (기본 null, 번호 0)
	 * @param { string | null } [request.pass] - ShaderPass 의 값. (기본 null 이면 셰이더의 패스 묶음 하나)
	 * @param { boolean } [request.isAmbientOcclusion] - 모서리 어둠 몸인지. (기본 false)
	 * @param { boolean } [request.isMorphed] - 모프 타깃을 넣은 것인지. (기본 false)
	 * @param { boolean } [request.isLodFaded] - LOD 교차 페이드 디더를 넣은 것인지. (기본 false)
	 * @param { boolean } [request.isAlphaTested] - 알파 시험 그림자 깊이인지. (기본 false)
	 * @param { number } [request.materialKeywordMask] - 재질 키워드 마스크. (기본 -1 이면 열쇠에 마스크를 넣지 않는다, 모두 켠 기본 변형)
	 * @param { number } [request.sceneKeywordMask] - 장면 키워드 마스크. (materialKeywordMask 가 0 이상일 때만 넣는다, 기본 0)
	 * @param { string } [request.indirectMode] - 간접광 길. (IndirectMode, 기본 hemisphere 면 열쇠에 넣지 않는다)
	 * @param { boolean } [request.isPointLightListed] - 물체마다 고른 점광 번호 목록을 도는 몸인지. (점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많은 장면, 기본 false)
	 * @returns { string } 열쇠.
	 * @example
	 * import { ShaderProgramCache, ShaderLibrary } from "./vanilla.js";
	 * const toonShader = ShaderLibrary.find("vanilla/toon");
	 * const key = ShaderProgramCache.readProgramKey({ shader: toonShader, isMorphed: true });
	 * if (key !== ShaderProgramCache.readProgramKey({ shader: toonShader, isMorphed: true }) || key === ShaderProgramCache.readProgramKey({ shader: toonShader })) {
	 * 	throw new Error("unexpected key " + key);
	 * }
	 */
	static readProgramKey(request) {
		const material = request.material !== undefined ? request.material : null;
		const instanceLayout = request.instanceLayout !== undefined ? request.instanceLayout : null;
		let key = `${material !== null ? material.getId() : 0}/${instanceLayout !== null ? instanceLayout.getId() : 0}/s${request.shader.getId()}`;
		if (request.isAmbientOcclusion === true) {
			key += "/ao";
		}
		if (request.isMorphed === true) {
			key += "/morph";
		}
		if (request.isLodFaded === true) {
			key += "/lodFade";
		}
		if (request.pass !== undefined && request.pass !== null) {
			key += `/${request.pass}`;
		}
		if (request.isAlphaTested === true) {
			key += "/alphaTest";
		}
		const materialKeywordMask = typeof request.materialKeywordMask === "number" ? request.materialKeywordMask : -1;
		if (materialKeywordMask >= 0) {
			key += `/v${materialKeywordMask}/${typeof request.sceneKeywordMask === "number" ? request.sceneKeywordMask : 0}`;
		}
		if (request.indirectMode !== undefined && request.indirectMode !== IndirectMode.hemisphere) {
			key += `/i${request.indirectMode}`;
		}
		if (request.isPointLightListed === true) {
			key += "/pointLightList";
		}
		return key;
	}

	//==============================================================================
	// 패스 하나의 프로그램 짓기 시작. (셰이더가 지은 소스로, isDeferred 면 컴파일만 맡기고 ShaderProgram.finishBuild 로 끝낸다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 셰이더.
	 * @param { object } request - Shader.readProgramSources 의 요청.
	 * @param { boolean } isDeferred - 컴파일만 맡길 때 true.
	 * @returns { ShaderProgram } 지은 프로그램. (셰이더가 그 패스를 내지 않거나 짓지 못하면 던진다)
	 */
	startProgram(shader, request, isDeferred) {
		let sources = shader.readProgramSources(request);
		if (sources === null) {
			throw new System.Error(`ShaderProgramCache: 셰이더 ${shader.getName()} 는 패스 ${request.pass} 를 내지 않는다`);
		}
		if (request.isPointLightListed === true) {
			// 점광이 많은 장면의 몸. (바꿀 자리가 없는 글이면 보통 글 그대로 짓고, 렌더러가 고른 빛을 옛 유니폼에 올린다)
			const listedSources = insertPointLightList(sources, request);
			sources = listedSources !== null ? listedSources : sources;
		}
		return new ShaderProgram(this.#webGL2RenderingContext, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable, isDeferred);
	}

	//==============================================================================
	// 처음 보는 변형을 맡기고 기본 변형으로 그릴지 정하기. (기본 true)
	//==============================================================================
	/**
	 * @param { boolean } isAsync - true 면 처음 보는 변형을 병렬 컴파일에 맡기고 다 지어질 때까지 기본 변형으로 그린다.
	 */
	setAsyncBuild(isAsync) {
		this.#isAsyncBuild = isAsync === true;
	}

	//==============================================================================
	// 처음 보는 변형을 맡기고 기본 변형으로 그리는지 읽기.
	//==============================================================================
	/**
	 * @returns { boolean } 맡기면 true.
	 */
	isAsyncBuild() {
		return this.#isAsyncBuild;
	}

	//==============================================================================
	// 지금 맡기는 길을 쓰는지. (setAsyncBuild 가 켰고 찍기 모드가 아닐 때)
	//==============================================================================
	/**
	 * @returns { boolean } 맡기는 길이면 true. (병렬 컴파일 확장은 isParallelCompileSupported 로 따로 본다)
	 */
	isAsyncBuildActive() {
		const engine = System.vanillaEngine;
		const isCaptureTimeStepFixed = engine !== undefined && engine !== null && engine.isCaptureTimeStepFixed();
		return this.#isAsyncBuild && !isCaptureTimeStepFixed;
	}

	//==============================================================================
	// 병렬 컴파일 확장이 있는지. (KHR_parallel_shader_compile)
	//==============================================================================
	/**
	 * @returns { boolean } 있으면 true.
	 */
	isParallelCompileSupported() {
		return ShaderProgram.isParallelCompileSupported(this.#webGL2RenderingContext);
	}

	//==============================================================================
	// 맡긴 짓기가 있는지.
	//==============================================================================
	/**
	 * @param { string } key - readProgramKey 의 열쇠.
	 * @returns { boolean } 있으면 true.
	 */
	hasPendingBuild(key) {
		return this.#pendingBuilds.has(key);
	}

	//==============================================================================
	// 맡긴 짓기 반환. (꺼내지 않는다)
	//==============================================================================
	/**
	 * @param { string } key - readProgramKey 의 열쇠.
	 * @returns { Array<ShaderProgram | null> | ShaderProgram | undefined } 맡긴 프로그램. (없으면 undefined)
	 */
	getPendingBuild(key) {
		return this.#pendingBuilds.get(key);
	}

	//==============================================================================
	// 맡긴 짓기 넣기.
	//==============================================================================
	/**
	 * @param { string } key - readProgramKey 의 열쇠.
	 * @param { Array<ShaderProgram | null> | ShaderProgram } pending - 컴파일을 맡긴 프로그램. (패스 묶음이면 배열)
	 */
	setPendingBuild(key, pending) {
		this.#pendingBuilds.set(key, pending);
	}

	//==============================================================================
	// 맡긴 짓기 꺼내기. (꺼내면 맡긴 칸에서 빠진다, 없으면 null)
	//==============================================================================
	/**
	 * @param { string } key - readProgramKey 의 열쇠.
	 * @returns { Array<ShaderProgram | null> | ShaderProgram | null } 맡긴 프로그램. (없으면 null)
	 */
	takePendingBuild(key) {
		const pending = this.#pendingBuilds.get(key);
		if (pending === undefined) {
			return null;
		}
		this.#pendingBuilds.delete(key);
		return pending;
	}

	//==============================================================================
	// 재질의 맡긴 짓기 모두 지우기. (재질을 지울 때)
	//==============================================================================
	/**
	 * @param { MaterialBase } material - 재질.
	 */
	deleteMaterialPendingBuilds(material) {
		const prefix = `${material.getId()}/`;
		for (const key of System.Array.from(this.#pendingBuilds.keys())) {
			if (key.startsWith(prefix)) {
				ShaderProgramCache.deletePrograms(this.takePendingBuild(key));
			}
		}
	}

	//==============================================================================
	// 프로그램 지우기. (맡겨 두었다가 쓰지 않게 된 것, null 이면 하지 않는다)
	//==============================================================================
	/**
	 * @static
	 * @param { Array<ShaderProgram | null> | ShaderProgram | null } pending - 지울 프로그램.
	 */
	static deletePrograms(pending) {
		if (pending === null || pending === undefined) {
			return;
		}
		for (const shaderProgram of System.Array.isArray(pending) ? pending : [pending]) {
			if (shaderProgram !== null) {
				shaderProgram.destroy();
			}
		}
	}

	//==============================================================================
	// 샘플러 한도를 넘어 알렸는지.
	//==============================================================================
	/**
	 * @param { string } key - 알림의 열쇠. (재질, 키워드 마스크, 모서리 어둠을 뺐는지를 이은 글)
	 * @returns { boolean } 알렸으면 true.
	 */
	isSamplerLimitReported(key) {
		return this.#samplerLimitReports.has(key);
	}

	//==============================================================================
	// 샘플러 한도를 넘어 알린 것 기억하기.
	//==============================================================================
	/**
	 * @param { string } key - 알림의 열쇠.
	 */
	addSamplerLimitReport(key) {
		this.#samplerLimitReports.add(key);
	}

	//==============================================================================
	// 맡긴 컴파일과 링크 명령을 GPU 프로세스로 보내기. (그리지 않는 프레임에도 맡긴 짓기가 나아가게)
	//==============================================================================
	flush() {
		this.#webGL2RenderingContext.flush();
	}

	//==============================================================================
	// 맡긴 짓기 모두 지우기. (렌더러를 치울 때)
	//==============================================================================
	destroy() {
		for (const pending of this.#pendingBuilds.values()) {
			ShaderProgramCache.deletePrograms(pending);
		}
		this.#pendingBuilds.clear();
	}
}


//==============================================================================
// 프로그램 변형 미리 짓기의 진행. (렌더러의 미리 짓기가 돌려준다, 유니티 ShaderVariantCollection.WarmUp 의 진행)
// - 맡긴 짓기를 프레임마다 한 걸음씩(SHADER_PREWARM_FINISH_PER_STEP 개까지) 끝낸다. 걸음은 렌더러의 advance 함수가 한다.
//==============================================================================
/**
 * @class
 * @example <caption>걸음 함수를 받아 다 지을 때까지 기다리기</caption>
 * import { ShaderProgramPrewarm } from "./vanilla.js";
 * let stepCount = 0;
 * const prewarm = new ShaderProgramPrewarm((unitList) => {
 * 	stepCount += 1;
 * 	unitList.pop();
 * 	return unitList.length === 0;
 * }, ["first", "second"]);
 * prewarm.wait().then(() => {
 * 	if (!prewarm.isReady() || stepCount !== 2) {
 * 		throw new Error("prewarm steps " + stepCount);
 * 	}
 * });
 */
export class ShaderProgramPrewarm {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Function } */ #advance;
	/** @private @type { Array<object> } */ #unitList;
	/** @private @type { number } */ #totalCount; // 만들 때 맡긴 칸 수.
	/** @private @type { boolean } */ #isReady;
	/** @private @type { boolean } */ #isGroupDriven; // 묶음(ShaderProgramPrewarmGroup)이 걸음을 맡았는지. (참이면 스스로 다음 프레임을 부르지 않는다)
	/** @private @type { Promise<void> } */ #promise;
	/** @private @type { Function } */ #resolve;

	//==============================================================================
	// 생성. (만들자마자 한 걸음을 간다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Function } advance - 한 걸음. ((unitList) → 모두 끝났으면 true, 끝낸 칸은 배열에서 뺀다)
	 * @param { Array<object> } unitList - 맡긴 칸.
	 */
	constructor(advance, unitList) {
		this.#advance = advance;
		this.#unitList = unitList;
		this.#totalCount = unitList.length;
		this.#isReady = false;
		this.#isGroupDriven = false;
		this.#resolve = null;
		this.#promise = new System.Promise((resolve) => {
			this.#resolve = resolve;
		});
		this.step();
	}

	//==============================================================================
	// 한 걸음. (끝난 컴파일을 끝내고, 남았으면 다음 프레임에 다시, 묶음이 걸음을 맡았으면 하지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	step() {
		if (this.#isGroupDriven || this.stepOnce()) {
			return;
		}
		if (typeof System.requestAnimationFrame === "function") {
			System.requestAnimationFrame(() => {
				this.step();
			});
		}
		else {
			System.setTimeout(() => {
				this.step();
			}, 16);
		}
	}

	//==============================================================================
	// 한 걸음만 가기. (다음 프레임을 부르지 않는다, 묶음의 update 가 부른다)
	//==============================================================================
	/**
	 * @returns { boolean } 모두 지었으면 true.
	 * @private
	 */
	stepOnce() {
		if (this.#isReady) {
			return true;
		}
		if (this.#advance(this.#unitList)) {
			this.#isReady = true;
			this.#resolve();
		}
		return this.#isReady;
	}

	//==============================================================================
	// 걸음을 묶음에 맡기기. (ShaderProgramPrewarmGroup.add 가 부른다, 그 뒤로는 스스로 다음 프레임을 부르지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	attachGroup() {
		this.#isGroupDriven = true;
	}

	//==============================================================================
	// 다 지었는지.
	//==============================================================================
	/**
	 * @returns { boolean } 모두 지었으면 true. (그려도 되지만 안 지은 것은 그 자리에서 짓는다)
	 */
	isReady() {
		return this.#isReady;
	}

	//==============================================================================
	// 맡긴 칸 수 반환. (만들 때의 수, 그 자리에서 이미 지은 것은 들지 않는다)
	//==============================================================================
	/**
	 * @returns { number } 칸 수.
	 * @example
	 * import { ShaderProgramPrewarm } from "./vanilla.js";
	 * const prewarm = new ShaderProgramPrewarm((unitList) => {
	 * 	unitList.pop();
	 * 	return unitList.length === 0;
	 * }, ["first", "second", "third"]);
	 * if (prewarm.getTotalCount() !== 3 || prewarm.getFinishedCount() !== 1) {
	 * 	throw new Error("counts " + prewarm.getFinishedCount() + "/" + prewarm.getTotalCount());
	 * }
	 */
	getTotalCount() {
		return this.#totalCount;
	}

	//==============================================================================
	// 끝낸 칸 수 반환. (맡긴 칸에서 빠진 것, 다 지었으면 getTotalCount 와 같다)
	//==============================================================================
	/**
	 * @returns { number } 끝낸 칸 수.
	 */
	getFinishedCount() {
		if (this.#isReady) {
			return this.#totalCount;
		}
		return System.Math.max(0, this.#totalCount - this.#unitList.length);
	}

	//==============================================================================
	// 진행률 반환. (끝낸 칸 / 맡긴 칸, 맡긴 칸이 없으면 다 지었을 때 1)
	//==============================================================================
	/**
	 * @returns { number } 0 ~ 1.
	 * @example
	 * import { ShaderProgramPrewarm } from "./vanilla.js";
	 * const prewarm = new ShaderProgramPrewarm((unitList) => {
	 * 	unitList.pop();
	 * 	return unitList.length === 0;
	 * }, ["first", "second", "third", "fourth"]);
	 * if (prewarm.getProgress() !== 0.25) {
	 * 	throw new Error("progress " + prewarm.getProgress());
	 * }
	 */
	getProgress() {
		if (this.#totalCount === 0) {
			return this.#isReady ? 1 : 0;
		}
		return this.getFinishedCount() / this.#totalCount;
	}

	//==============================================================================
	// 다 지을 때까지 기다리기.
	//==============================================================================
	/**
	 * @returns { Promise<void> } 다 지으면 풀리는 약속. (묶음에 넣었으면 묶음의 update 나 wait 가 걸음을 간다)
	 */
	wait() {
		return this.#promise;
	}
}


//==============================================================================
// 장면 미리 짓기 묶음. (여러 렌더러와 후처리의 미리 짓기를 모아 프레임 시간 예산 안에서 나눠 짓고 진행률을 묻는다)
// - 유니티 ShaderVariantCollection.WarmUpProgressively(변형 수만큼씩 나눠 짓고 끝났는지 돌려줌)와 warmedUpVariantCount, variantCount, 언리얼 PSO 미리 캐시의 남은 수와 같은 자리다.
// - 넣는 것: ShaderProgramPrewarm 과 그 파생. (ToonRenderer.prewarmDrawQueue, PostProcessStack.prewarm, SkinnedModelRenderer.prewarm 의 결과)
// - update(밀리초) 를 프레임마다 부른다. 넣은 것을 돌아가며 한 걸음씩(SHADER_PREWARM_FINISH_PER_STEP 개까지) 가고, 예산을 다 쓰거나 더 나아갈 것이 없으면(병렬 컴파일을 기다림) 돌아온다.
//   넣은 것은 스스로 다음 프레임을 부르지 않는다. update 를 부르지 않으려면 wait 가 프레임마다 SHADER_PREWARM_TIME_BUDGET 으로 부른다.
// - 병렬 컴파일 확장(KHR_parallel_shader_compile)이 있으면 컴파일은 미리 짓기를 부를 때 맡겨져 GPU 쪽에서 돌고, 예산은 끝내기(결과 확인, 칸에 넣기)와 그 자리에서 짓는 것(전체 화면 패스)에 쓴다.
//   확장이 없으면 툰 그리기 줄의 변형은 미리 짓기를 부를 때 그 자리에서 지어져 있고, 후처리와 다른 렌더러의 것은 update 의 예산 안에서 하나씩 짓는다.
// - 다 짓기 전에 그려도 된다. 아직 안 지은 것은 그 렌더러가 하던 대로 한다. (그릴 때 그 자리에서 짓거나, 툰 렌더러가 setAsyncProgramBuild 로 맡기는 길이면 짓는 동안 기본 변형으로 그린다)
//==============================================================================
/**
 * @class
 * @example <caption>불러오는 동안 장면의 그리기 줄과 후처리를 미리 짓고 프레임마다 나눠 끝내기</caption>
 * import { ShaderProgramPrewarmGroup, ToonRenderer, PostProcessStack, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const postProcess = new PostProcessStack(webGL2RenderingContext, 320, 180);
 * postProcess.setFxaa(true, 0.5);
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#c0d0ff");
 * const mesh = renderer.createMesh(builder.readArrays());
 * const queue = new ToonDrawQueue();
 * queue.addMesh(mesh, Matrix4.createIdentity(), { castsShadow: false });
 * const group = new ShaderProgramPrewarmGroup();
 * group.add(renderer.prewarmDrawQueue(queue)).add(postProcess.prewarm());
 * const isReady = group.update(4);
 * console.log(isReady, group.getFinishedCount() + "/" + group.getTotalCount(), group.getProgress());
 * group.wait().then(() => {
 * 	if (!group.isReady() || group.getProgress() !== 1) {
 * 		throw new Error("group is not ready");
 * 	}
 * });
 */
export class ShaderProgramPrewarmGroup {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<ShaderProgramPrewarm> } */ #prewarmList; // 넣은 미리 짓기.
	/** @private @type { Promise<void> | null } */ #promise; // wait 가 돌려준 약속. (다 지으면 풀고 비운다)
	/** @private @type { Function | null } */ #resolve;

	//==============================================================================
	// 생성. (빈 묶음, 비었으면 다 지은 것)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		this.#prewarmList = [];
		this.#promise = null;
		this.#resolve = null;
	}

	//==============================================================================
	// 미리 짓기 넣기. (그 뒤로 걸음은 이 묶음이 간다)
	//==============================================================================
	/**
	 * @param { ShaderProgramPrewarm } prewarm - 넣을 미리 짓기. (ToonRenderer.prewarmDrawQueue, PostProcessStack.prewarm, SkinnedModelRenderer.prewarm 의 결과)
	 * @returns { ShaderProgramPrewarmGroup } 이 묶음. (이어 부르기)
	 * @example
	 * import { ShaderProgramPrewarmGroup, ShaderProgramPrewarm } from "./vanilla.js";
	 * const group = new ShaderProgramPrewarmGroup();
	 * group.add(new ShaderProgramPrewarm((unitList) => unitList.length === 0, []));
	 * if (!group.isReady() || group.getTotalCount() !== 0) {
	 * 	throw new Error("empty prewarm is not ready");
	 * }
	 */
	add(prewarm) {
		prewarm.attachGroup();
		this.#prewarmList.push(prewarm);
		return this;
	}

	//==============================================================================
	// 프레임마다 부르기. (시간 예산 안에서 넣은 것을 돌아가며 한 걸음씩 간다)
	// - 예산을 넘기면 그 자리에서 멈춘다. 한 걸음은 끊지 않으니 예산은 대략이다. (한 걸음은 SHADER_PREWARM_FINISH_PER_STEP 개까지)
	// - 한 바퀴를 돌아도 끝낸 것이 없으면(병렬 컴파일이 아직 돌고 있음) 예산이 남아도 돌아온다.
	//==============================================================================
	/**
	 * @param { number } [timeBudgetMilliseconds] - 이번 프레임에 쓸 시간. (밀리초, 기본 SHADER_PREWARM_TIME_BUDGET)
	 * @returns { boolean } 모두 지었으면 true.
	 * @example
	 * import { ShaderProgramPrewarmGroup, ShaderProgramPrewarm } from "./vanilla.js";
	 * const group = new ShaderProgramPrewarmGroup();
	 * group.add(new ShaderProgramPrewarm((unitList) => {
	 * 	unitList.pop();
	 * 	return unitList.length === 0;
	 * }, ["first", "second", "third"]));
	 * while (!group.update(4)) {
	 * }
	 * if (group.getFinishedCount() !== 3) {
	 * 	throw new Error("finished " + group.getFinishedCount());
	 * }
	 */
	update(timeBudgetMilliseconds = SHADER_PREWARM_TIME_BUDGET) {
		const startTime = System.performance.now();
		let isAdvanced = true;
		while (isAdvanced) {
			isAdvanced = false;
			for (const prewarm of this.#prewarmList) {
				if (prewarm.isReady()) {
					continue;
				}
				const finishedCount = prewarm.getFinishedCount();
				if (prewarm.stepOnce() || prewarm.getFinishedCount() > finishedCount) {
					isAdvanced = true;
				}
				if (System.performance.now() - startTime >= timeBudgetMilliseconds) {
					isAdvanced = false;
					break;
				}
			}
		}
		const isReady = this.isReady();
		if (isReady && this.#resolve !== null) {
			const resolve = this.#resolve;
			this.#promise = null;
			this.#resolve = null;
			resolve();
		}
		return isReady;
	}

	//==============================================================================
	// 다 지었는지. (넣은 것이 모두 다 지었거나 넣은 것이 없으면 true)
	//==============================================================================
	/**
	 * @returns { boolean } 모두 지었으면 true.
	 */
	isReady() {
		return this.#prewarmList.every((prewarm) => prewarm.isReady());
	}

	//==============================================================================
	// 다 지을 때까지 기다리기. (프레임마다 SHADER_PREWARM_TIME_BUDGET 으로 update 를 스스로 부른다)
	//==============================================================================
	/**
	 * @returns { Promise<void> } 다 지으면 풀리는 약속.
	 */
	wait() {
		if (this.isReady()) {
			return System.Promise.resolve();
		}
		if (this.#promise === null) {
			this.#promise = new System.Promise((resolve) => {
				this.#resolve = resolve;
			});
			this.driveFrame();
		}
		return this.#promise;
	}

	//==============================================================================
	// wait 의 한 프레임. (update 를 부르고, 남았으면 다음 프레임에 다시)
	//==============================================================================
	/**
	 * @private
	 */
	driveFrame() {
		if (this.update(SHADER_PREWARM_TIME_BUDGET)) {
			return;
		}
		if (typeof System.requestAnimationFrame === "function") {
			System.requestAnimationFrame(() => {
				this.driveFrame();
			});
		}
		else {
			System.setTimeout(() => {
				this.driveFrame();
			}, 16);
		}
	}

	//==============================================================================
	// 넣은 것의 맡긴 칸 수 합 반환.
	//==============================================================================
	/**
	 * @returns { number } 칸 수.
	 */
	getTotalCount() {
		let totalCount = 0;
		for (const prewarm of this.#prewarmList) {
			totalCount += prewarm.getTotalCount();
		}
		return totalCount;
	}

	//==============================================================================
	// 넣은 것의 끝낸 칸 수 합 반환.
	//==============================================================================
	/**
	 * @returns { number } 끝낸 칸 수.
	 */
	getFinishedCount() {
		let finishedCount = 0;
		for (const prewarm of this.#prewarmList) {
			finishedCount += prewarm.getFinishedCount();
		}
		return finishedCount;
	}

	//==============================================================================
	// 진행률 반환. (끝낸 칸 합 / 맡긴 칸 합, 칸이 없으면 다 지었을 때 1)
	//==============================================================================
	/**
	 * @returns { number } 0 ~ 1. (로딩 막대에 쓴다)
	 */
	getProgress() {
		const totalCount = this.getTotalCount();
		if (totalCount === 0) {
			return this.isReady() ? 1 : 0;
		}
		return this.getFinishedCount() / totalCount;
	}
}
