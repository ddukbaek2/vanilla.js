//==============================================================================
// 프레임 프로파일러. (개발용, 프레임 시간 창과 이름 붙은 GPU 범위)
// - 최근 FRAME_PROFILE_FRAME_COUNT(120) 프레임의 시간을 모아 가운데값, 90 % 값, 최대값(밀리초)을 낸다.
//   frame 은 앞 프레임 시작에서 이 프레임 시작까지의 간격, cpu 는 엔진 프레임 하나의 CPU 시간이고,
//   그 갈래 update(시간, 입력, 엔진 프레임 함수, 질문 창, 씬 tick)와 draw(화면 비우기, 씬 그리기, 로딩 화면, 정보창, 묶음 내보내기)를 따로 센다.
//   gpu 는 루트 범위 frame 의 GPU 시간이고, 이름 붙은 GPU 범위마다 total(안에 연 범위 포함)과 self(안에 연 범위를 뺀 것)를 낸다.
//   (언리얼 stat unit 의 Frame, Game, Draw, GPU 와 stat GPU 의 이름 붙은 범위, 유니티 FrameTimingManager 의 cpuFrameTime, gpuFrameTime 과 같은 셈)
// - frame 은 rAF 가 화면 주사율에 맞춰 부르므로 주사율 칸(16.7, 8.3 ms 같은)으로 뭉친다. 기기의 병목은 cpu 와 gpu 로 본다.
//   (rAF 를 세어 낸 초당 프레임은 40, 60, 120 처럼 뭉쳐 병목이 어디인지 말해 주지 않는다)
// - GPU 범위: 웹은 EXT_disjoint_timer_query_webgl2 의 TIME_ELAPSED_EXT 질의로 잰다.
//   타이머 질의는 한 번에 하나만 열리므로 범위 안에서 범위를 열면 바깥 범위의 질의를 닫고 안 범위의 질의를 연다. 안 범위를 닫으면 바깥 범위의 질의를 새로 연다.
//   질의 하나(조각)의 시간은 그때 열려 있던 범위 모두의 total 에 더하고, 맨 안쪽 범위의 self 에 더한다. (같은 이름이 겹쳐 열려도 total 에는 한 번)
//   결과는 GPU 가 다 그린 뒤에 나오므로 몇 프레임 늦게(보통 2 ~ 4 프레임) 프레임 시작에서 읽는다. 기다리는 프레임이 MAXIMUM_PENDING_GPU_FRAME_COUNT 에 이르면 그 프레임은 GPU 를 재지 않는다.
//   GPU_DISJOINT_EXT 가 서면(GPU 시계가 끊김: 전력 상태 바뀜, 다른 일) 기다리던 결과를 모두 버린다.
// - 질의가 없는 기기(확장이 없는 브라우저, 소프트웨어 렌더링)는 GPU 값 없이 CPU 시간과 그리기 수만 낸다. (isGpuTimerSupported 가 false)
// - 그리기 수: 2D(Graphic 의 지난 프레임 드로우 콜과 삼각형)에 툰 렌더러가 그린 것(countDraw)을 더한 지난 프레임 값이다.
// - 꺼져 있으면(기본) 엔진과 렌더러는 깃발 하나(붙은 프로파일러 수, Graphic 은 null 인지)만 보고 지나간다. 질의를 만들지 않고 시계를 읽지 않는다.
// - 같은 컨텍스트에는 하나만 건다. (Graphic.setFrameProfilerEnabled 를 켜면 엔진이 다음 프레임 첫머리에 건다)
// - 헤드리스에서 재기: rAF 를 세지 말고 이 값으로 잰다.
//   주소에 ?profile 을 붙이고(찍기 모드 ?capture=600&captureExit=1 과 함께 쓰면 찍을 때 콘솔에 "[Engine] 프레임 프로파일 ..." 한 줄을 남긴다)
//   puppeteer 같은 것으로 window.vanillaFrameProfile(Engine.readFrameProfile 과 같은 값)을 읽는다.
//   cpu 와 gpu 의 가운데값과 90 % 값을 견주고, frame 은 주사율 칸으로 뭉치므로 병목을 가르는 데 쓰지 않는다.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


/**
 * @example <caption>프레임 프로파일러를 켜고 CPU 가운데값 읽기</caption>
 * import { Engine, EngineConfiguration, Scene, FRAME_PROFILE_FRAME_COUNT } from "./build/vanilla.js";
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.useFrameProfiler = true;
 * const engine = new Engine(engineConfiguration);
 * engine.run(new Scene());
 * await engine.waitForNextEngineFrame();
 * await engine.waitForNextEngineFrame();
 * const frameProfile = engine.readFrameProfile();
 * if (frameProfile.cpuTime.sampleCount > FRAME_PROFILE_FRAME_COUNT) {
 * 	throw new Error("the window holds at most FRAME_PROFILE_FRAME_COUNT frames");
 * }
 * console.log(frameProfile.cpuTime.median);
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 시간 창의 프레임 수. (최근 이만큼의 프레임으로 가운데값, 90 % 값, 최대값을 낸다)
export const FRAME_PROFILE_FRAME_COUNT = 120;

// GPU 결과를 기다리는 프레임 수의 상한. (이에 이르면 그 프레임은 GPU 를 재지 않는다)
const MAXIMUM_PENDING_GPU_FRAME_COUNT = 5;

// 루트 범위 이름. (엔진 프레임 전체, 프레임 시작에 열고 끝에 닫는다)
export const FRAME_PROFILE_ROOT_SCOPE_NAME = "frame";

// 질의 결과의 단위를 밀리초로. (나노초)
const NANOSECONDS_PER_MILLISECOND = 1000000;

// CPU 갈래. (switchCpuSection 이 받는다)
export const FrameProfilerSection = System.Object.freeze({
	other: 0, // 갈래에 들지 않는 일. (크기 맞추기, 커서, 입력 플래그 지우기)
	update: 1, // 시간, 입력, 엔진 프레임 함수, 질문 창, 씬 tick.
	draw: 2, // 화면 비우기, 씬 그리기, 로딩 화면, 정보창, 묶음 내보내기.
});

// 컨텍스트 -> 붙은 프로파일러.
const profilerTable = new System.WeakMap();

// 붙은 프로파일러 수. (0 이면 렌더러의 범위와 그리기 수 함수가 이 깃발만 보고 지나간다)
let attachedCount = 0;


//==============================================================================
// 시간 창. (최근 FRAME_PROFILE_FRAME_COUNT 개의 값, 밀리초)
//==============================================================================
class FrameTimeWindow extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Float64Array } */ #sampleList;
	/** @private @type { number } */ #sampleCount; // 든 값 수. (FRAME_PROFILE_FRAME_COUNT 까지)
	/** @private @type { number } */ #writeIndex; // 다음에 쓸 칸.

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.#sampleList = new System.Float64Array(FRAME_PROFILE_FRAME_COUNT);
		this.#sampleCount = 0;
		this.#writeIndex = 0;
	}

	//==============================================================================
	// 값 하나 넣기. (꽉 찼으면 가장 오래된 값을 덮는다)
	//==============================================================================
	/**
	 * @param { number } value 넣을 값. (밀리초)
	 */
	push(value) {
		this.#sampleList[this.#writeIndex] = value;
		this.#writeIndex = (this.#writeIndex + 1) % FRAME_PROFILE_FRAME_COUNT;
		if (this.#sampleCount < FRAME_PROFILE_FRAME_COUNT) {
			this.#sampleCount += 1;
		}
	}

	//==============================================================================
	// 비우기.
	//==============================================================================
	clear() {
		this.#sampleCount = 0;
		this.#writeIndex = 0;
	}

	//==============================================================================
	// 통계 읽기. (가운데값은 값 수가 짝수면 가운데 둘의 평균, 90 % 값은 가장 가까운 순위 ceil(0.9 x 수) 번째, 값이 없으면 모두 0)
	//==============================================================================
	/**
	 * @returns { { sampleCount: number, median: number, percentile90: number, maximum: number } } 값 수, 가운데값, 90 % 값, 최대값. (밀리초)
	 */
	readStatistics() {
		const sampleCount = this.#sampleCount;
		if (sampleCount === 0) {
			return { sampleCount: 0, median: 0, percentile90: 0, maximum: 0 };
		}
		const sortedList = this.#sampleList.slice(0, sampleCount);
		sortedList.sort();
		const middleIndex = System.Math.floor(sampleCount / 2);
		let median = sortedList[middleIndex];
		if (sampleCount % 2 === 0) {
			median = (sortedList[middleIndex - 1] + sortedList[middleIndex]) / 2;
		}
		const percentileIndex = System.Math.ceil(sampleCount * 0.9) - 1;
		const percentile90 = sortedList[percentileIndex];
		const maximum = sortedList[sampleCount - 1];
		return { sampleCount: sampleCount, median: median, percentile90: percentile90, maximum: maximum };
	}
}


//==============================================================================
// 프레임 프로파일러 클래스.
//==============================================================================
export class FrameProfiler extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { boolean } */ #isAttached; // 컨텍스트에 붙어 있는지. (떼면 거짓, 뗀 뒤의 호출은 아무것도 하지 않는다)

	// CPU.
	/** @private @type { boolean } */ #isFrameActive; // beginFrame 과 endFrame 사이인지.
	/** @private @type { number } */ #lastFrameStartTime; // 앞 프레임의 시작 시각. (밀리초, 없으면 -1)
	/** @private @type { number } */ #frameStartTime; // 이 프레임의 시작 시각. (밀리초)
	/** @private @type { number } */ #sectionStartTime; // 지금 갈래가 시작한 시각. (밀리초)
	/** @private @type { number } */ #currentSection; // 지금 갈래. (FrameProfilerSection)
	/** @private @type { Float64Array } */ #sectionTimeList; // 이 프레임의 갈래마다 시간. (밀리초)
	/** @private @type { FrameTimeWindow } */ #frameTimeWindow;
	/** @private @type { FrameTimeWindow } */ #cpuTimeWindow;
	/** @private @type { FrameTimeWindow } */ #updateTimeWindow;
	/** @private @type { FrameTimeWindow } */ #drawTimeWindow;

	// GPU.
	/** @private @type { object | null } */ #timerQueryExtension; // EXT_disjoint_timer_query_webgl2. (없으면 null)
	/** @private @type { boolean } */ #isExtensionLookupNeeded; // 컨텍스트가 되살아나 확장을 다시 얻어야 하는지.
	/** @private @type { boolean } */ #isGpuFrameActive; // 이 프레임에 GPU 를 재는지.
	/** @private @type { Array<string> } */ #scopeNameList; // 범위 번호 -> 이름. (처음 연 차례, 0 은 루트)
	/** @private @type { Map<string, number> } */ #scopeIndexTable; // 이름 -> 범위 번호.
	/** @private @type { Array<FrameTimeWindow> } */ #scopeTotalWindowList; // 범위마다 total 시간 창.
	/** @private @type { Array<FrameTimeWindow> } */ #scopeSelfWindowList; // 범위마다 self 시간 창.
	/** @private @type { Array<number> } */ #scopeStack; // 열린 범위 번호. (바닥이 루트)
	/** @private @type { WebGLQuery | null } */ #activeQuery; // 열려 있는 질의.
	/** @private @type { Array<number> | null } */ #activeScopePath; // 열려 있는 질의를 열 때의 범위 번호들.
	/** @private @type { Array<{ query: WebGLQuery, scopePath: Array<number> }> } */ #segmentList; // 이 프레임의 조각.
	/** @private @type { Array<{ segmentList: Array<object>, scopeCount: number }> } */ #pendingFrameList; // 결과를 기다리는 프레임. (오래된 것부터)
	/** @private @type { Array<WebGLQuery> } */ #queryPool; // 다 쓴 질의.

	// 그리기 수.
	/** @private @type { number } */ #drawCallCount; // 이 프레임에 툰 렌더러가 센 드로우 콜.
	/** @private @type { number } */ #triangleCount; // 이 프레임에 툰 렌더러가 센 삼각형.
	/** @private @type { number } */ #lastFrameDrawCallCount3D; // 지난 프레임의 툰 렌더러 드로우 콜.
	/** @private @type { number } */ #lastFrameTriangleCount3D; // 지난 프레임의 툰 렌더러 삼각형.
	/** @private @type { number } */ #lastFrameDrawCallCount2D; // 지난 프레임의 2D 드로우 콜. (Graphic.beginFrameStatistics 가 넘긴다)
	/** @private @type { number } */ #lastFrameTriangleCount2D; // 지난 프레임의 2D 삼각형.

	//==============================================================================
	// 생성. (attach 로 만든다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 잴 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#isAttached = true;
		this.#isFrameActive = false;
		this.#lastFrameStartTime = -1;
		this.#frameStartTime = 0;
		this.#sectionStartTime = 0;
		this.#currentSection = FrameProfilerSection.other;
		this.#sectionTimeList = new System.Float64Array(3);
		this.#frameTimeWindow = new FrameTimeWindow();
		this.#cpuTimeWindow = new FrameTimeWindow();
		this.#updateTimeWindow = new FrameTimeWindow();
		this.#drawTimeWindow = new FrameTimeWindow();
		this.#timerQueryExtension = null;
		this.#isExtensionLookupNeeded = true;
		this.#isGpuFrameActive = false;
		this.#scopeNameList = [];
		this.#scopeIndexTable = new System.Map();
		this.#scopeTotalWindowList = [];
		this.#scopeSelfWindowList = [];
		this.#scopeStack = [];
		this.#activeQuery = null;
		this.#activeScopePath = null;
		this.#segmentList = [];
		this.#pendingFrameList = [];
		this.#queryPool = [];
		this.#drawCallCount = 0;
		this.#triangleCount = 0;
		this.#lastFrameDrawCallCount3D = 0;
		this.#lastFrameTriangleCount3D = 0;
		this.#lastFrameDrawCallCount2D = 0;
		this.#lastFrameTriangleCount2D = 0;
		this.readScopeIndex(FRAME_PROFILE_ROOT_SCOPE_NAME);
		this.lookUpTimerQueryExtension();
	}

	//==============================================================================
	// 컨텍스트에 붙이기. (이미 붙었으면 그것을 돌려준다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 잴 컨텍스트.
	 * @returns { FrameProfiler } 그 컨텍스트의 프로파일러.
	 */
	static attach(webGL2RenderingContext) {
		let frameProfiler = profilerTable.get(webGL2RenderingContext);
		if (frameProfiler === undefined) {
			frameProfiler = new FrameProfiler(webGL2RenderingContext);
			profilerTable.set(webGL2RenderingContext, frameProfiler);
			attachedCount += 1;
		}
		return frameProfiler;
	}

	//==============================================================================
	// 컨텍스트에서 떼기. (열린 질의를 닫고 질의를 모두 지운다, 붙지 않았으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 뗄 컨텍스트.
	 */
	static detach(webGL2RenderingContext) {
		const frameProfiler = profilerTable.get(webGL2RenderingContext);
		if (frameProfiler === undefined) {
			return;
		}
		profilerTable.delete(webGL2RenderingContext);
		attachedCount -= 1;
		frameProfiler.release();
	}

	//==============================================================================
	// 컨텍스트에 붙은 프로파일러 읽기.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 컨텍스트.
	 * @returns { FrameProfiler | null } 붙은 프로파일러. (없으면 null)
	 */
	static read(webGL2RenderingContext) {
		if (attachedCount === 0) {
			return null;
		}
		const frameProfiler = profilerTable.get(webGL2RenderingContext);
		return frameProfiler !== undefined ? frameProfiler : null;
	}

	//==============================================================================
	// 컨텍스트의 GPU 범위 열기. (렌더러가 부른다, 붙은 프로파일러가 없으면 깃발 하나만 본다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 그리는 컨텍스트.
	 * @param { string } name 범위 이름.
	 */
	static beginGpuScopeOn(webGL2RenderingContext, name) {
		if (attachedCount === 0) {
			return;
		}
		const frameProfiler = profilerTable.get(webGL2RenderingContext);
		if (frameProfiler !== undefined) {
			frameProfiler.beginGpuScope(name);
		}
	}

	//==============================================================================
	// 컨텍스트의 GPU 범위 닫기. (렌더러가 부른다, 붙은 프로파일러가 없으면 깃발 하나만 본다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 그리는 컨텍스트.
	 */
	static endGpuScopeOn(webGL2RenderingContext) {
		if (attachedCount === 0) {
			return;
		}
		const frameProfiler = profilerTable.get(webGL2RenderingContext);
		if (frameProfiler !== undefined) {
			frameProfiler.endGpuScope();
		}
	}

	//==============================================================================
	// 컨텍스트의 그리기 수 세기. (툰 렌더러가 드로우 콜마다 부른다, 붙은 프로파일러가 없으면 깃발 하나만 본다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 그리는 컨텍스트.
	 * @param { number } indexCount 그 드로우 콜의 삼각형 번호 수.
	 * @param { number } instanceCount 인스턴스 수. (0 이면 보통 그리기)
	 */
	static countDrawOn(webGL2RenderingContext, indexCount, instanceCount) {
		if (attachedCount === 0) {
			return;
		}
		const frameProfiler = profilerTable.get(webGL2RenderingContext);
		if (frameProfiler !== undefined) {
			frameProfiler.countDraw(indexCount, instanceCount);
		}
	}

	//==============================================================================
	// 타이머 질의 확장 얻기. (처음과 컨텍스트가 되살아난 뒤)
	//==============================================================================
	/**
	 * @private
	 */
	lookUpTimerQueryExtension() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (webGL2RenderingContext.isContextLost()) {
			return;
		}
		this.#timerQueryExtension = webGL2RenderingContext.getExtension("EXT_disjoint_timer_query_webgl2");
		this.#isExtensionLookupNeeded = false;
	}

	//==============================================================================
	// 범위 번호 읽기. (처음 보는 이름이면 번호를 주고 시간 창을 만든다)
	//==============================================================================
	/**
	 * @private
	 * @param { string } name 범위 이름.
	 * @returns { number } 범위 번호.
	 */
	readScopeIndex(name) {
		const scopeIndex = this.#scopeIndexTable.get(name);
		if (scopeIndex !== undefined) {
			return scopeIndex;
		}
		const newScopeIndex = this.#scopeNameList.length;
		this.#scopeNameList.push(name);
		this.#scopeIndexTable.set(name, newScopeIndex);
		this.#scopeTotalWindowList.push(new FrameTimeWindow());
		this.#scopeSelfWindowList.push(new FrameTimeWindow());
		return newScopeIndex;
	}

	//==============================================================================
	// 프레임 시작. (엔진이 프레임 첫머리에 부른다)
	// - 앞 프레임과의 간격을 넣고, 기다리던 GPU 결과를 읽고, 툰 렌더러의 그리기 수를 지난 프레임 값으로 넘기고, 루트 범위를 연다.
	//==============================================================================
	/**
	 * @param { number } timestamp 지금 시각. (밀리초, performance.now)
	 */
	beginFrame(timestamp) {
		if (!this.#isAttached) {
			return;
		}
		if (this.#isFrameActive) {
			this.endFrame();
		}
		if (this.#lastFrameStartTime >= 0) {
			this.#frameTimeWindow.push(timestamp - this.#lastFrameStartTime);
		}
		this.#lastFrameStartTime = timestamp;
		this.#frameStartTime = timestamp;
		this.#sectionStartTime = timestamp;
		this.#currentSection = FrameProfilerSection.other;
		this.#sectionTimeList.fill(0);
		this.#isFrameActive = true;

		this.#lastFrameDrawCallCount3D = this.#drawCallCount;
		this.#lastFrameTriangleCount3D = this.#triangleCount;
		this.#drawCallCount = 0;
		this.#triangleCount = 0;

		// GPU. (컨텍스트를 잃었으면 질의가 모두 죽었으니 잊고 이 프레임은 재지 않는다)
		this.#isGpuFrameActive = false;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (webGL2RenderingContext.isContextLost()) {
			this.forgetGpuQueries();
			return;
		}
		if (this.#isExtensionLookupNeeded) {
			this.lookUpTimerQueryExtension();
		}
		if (this.#timerQueryExtension === null) {
			return;
		}
		this.collectGpuResults();
		if (this.#pendingFrameList.length >= MAXIMUM_PENDING_GPU_FRAME_COUNT) {
			return;
		}
		this.#isGpuFrameActive = true;
		this.#scopeStack.length = 0;
		this.#scopeStack.push(0);
		this.restartGpuSegment();
	}

	//==============================================================================
	// CPU 갈래 바꾸기. (앞 갈래에 지난 시간을 더하고 지금부터 받은 갈래로 센다, 프레임 밖이면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @param { number } section FrameProfilerSection 의 값.
	 */
	switchCpuSection(section) {
		if (!this.#isFrameActive) {
			return;
		}
		const now = System.performance.now();
		this.#sectionTimeList[this.#currentSection] += now - this.#sectionStartTime;
		this.#sectionStartTime = now;
		this.#currentSection = section;
	}

	//==============================================================================
	// 프레임 끝. (엔진이 그리기를 다 내보낸 뒤 부른다, 열린 범위를 모두 닫고 이 프레임의 CPU 시간을 넣는다)
	//==============================================================================
	endFrame() {
		if (!this.#isAttached || !this.#isFrameActive) {
			return;
		}
		const now = System.performance.now();
		this.#sectionTimeList[this.#currentSection] += now - this.#sectionStartTime;
		this.#cpuTimeWindow.push(now - this.#frameStartTime);
		this.#updateTimeWindow.push(this.#sectionTimeList[FrameProfilerSection.update]);
		this.#drawTimeWindow.push(this.#sectionTimeList[FrameProfilerSection.draw]);
		this.#isFrameActive = false;

		if (this.#isGpuFrameActive) {
			this.#scopeStack.length = 0;
			this.restartGpuSegment();
			if (this.#segmentList.length > 0) {
				this.#pendingFrameList.push({ segmentList: this.#segmentList, scopeCount: this.#scopeNameList.length });
				this.#segmentList = [];
			}
			this.#isGpuFrameActive = false;
		}
	}

	//==============================================================================
	// GPU 범위 열기. (이 프레임에 GPU 를 재지 않으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @param { string } name 범위 이름.
	 */
	beginGpuScope(name) {
		if (!this.#isGpuFrameActive) {
			return;
		}
		const scopeIndex = this.readScopeIndex(name);
		this.#scopeStack.push(scopeIndex);
		this.restartGpuSegment();
	}

	//==============================================================================
	// GPU 범위 닫기. (맨 안쪽 범위를 닫는다, 루트만 남았거나 이 프레임에 GPU 를 재지 않으면 아무것도 하지 않는다)
	//==============================================================================
	endGpuScope() {
		if (!this.#isGpuFrameActive || this.#scopeStack.length <= 1) {
			return;
		}
		this.#scopeStack.pop();
		this.restartGpuSegment();
	}

	//==============================================================================
	// 조각 다시 열기. (열린 질의를 닫아 조각으로 남기고, 열린 범위가 있으면 새 질의를 연다)
	//==============================================================================
	/**
	 * @private
	 */
	restartGpuSegment() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const timerQueryExtension = this.#timerQueryExtension;
		if (this.#activeQuery !== null) {
			webGL2RenderingContext.endQuery(timerQueryExtension.TIME_ELAPSED_EXT);
			this.#segmentList.push({ query: this.#activeQuery, scopePath: this.#activeScopePath });
			this.#activeQuery = null;
			this.#activeScopePath = null;
		}
		if (this.#scopeStack.length === 0) {
			return;
		}
		let query = this.#queryPool.pop();
		if (query === undefined) {
			query = webGL2RenderingContext.createQuery();
			if (query === null) {
				return;
			}
		}
		webGL2RenderingContext.beginQuery(timerQueryExtension.TIME_ELAPSED_EXT, query);
		this.#activeQuery = query;
		this.#activeScopePath = this.#scopeStack.slice();
	}

	//==============================================================================
	// 기다리던 GPU 결과 읽기. (오래된 프레임부터 결과가 난 것까지, GPU 시계가 끊겼으면 모두 버린다)
	//==============================================================================
	/**
	 * @private
	 */
	collectGpuResults() {
		const pendingFrameList = this.#pendingFrameList;
		if (pendingFrameList.length === 0) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const timerQueryExtension = this.#timerQueryExtension;
		const isDisjoint = webGL2RenderingContext.getParameter(timerQueryExtension.GPU_DISJOINT_EXT);
		if (isDisjoint) {
			for (const pendingFrame of pendingFrameList) {
				for (const segment of pendingFrame.segmentList) {
					this.#queryPool.push(segment.query);
				}
			}
			pendingFrameList.length = 0;
			return;
		}
		while (pendingFrameList.length > 0) {
			const pendingFrame = pendingFrameList[0];
			const segmentList = pendingFrame.segmentList;
			const lastQuery = segmentList[segmentList.length - 1].query;
			const isAvailable = webGL2RenderingContext.getQueryParameter(lastQuery, webGL2RenderingContext.QUERY_RESULT_AVAILABLE);
			if (!isAvailable) {
				break;
			}
			pendingFrameList.shift();
			const scopeCount = pendingFrame.scopeCount;
			const totalTimeList = new System.Float64Array(scopeCount);
			const selfTimeList = new System.Float64Array(scopeCount);
			for (const segment of segmentList) {
				const nanoseconds = webGL2RenderingContext.getQueryParameter(segment.query, webGL2RenderingContext.QUERY_RESULT);
				const milliseconds = nanoseconds / NANOSECONDS_PER_MILLISECOND;
				const scopePath = segment.scopePath;
				for (let pathIndex = 0; pathIndex < scopePath.length; ++pathIndex) {
					const scopeIndex = scopePath[pathIndex];
					if (scopePath.indexOf(scopeIndex) === pathIndex) {
						totalTimeList[scopeIndex] += milliseconds;
					}
				}
				const innermostScopeIndex = scopePath[scopePath.length - 1];
				selfTimeList[innermostScopeIndex] += milliseconds;
				this.#queryPool.push(segment.query);
			}
			for (let scopeIndex = 0; scopeIndex < scopeCount; ++scopeIndex) {
				this.#scopeTotalWindowList[scopeIndex].push(totalTimeList[scopeIndex]);
				this.#scopeSelfWindowList[scopeIndex].push(selfTimeList[scopeIndex]);
			}
		}
	}

	//==============================================================================
	// GPU 질의 잊기. (컨텍스트를 잃어 질의가 죽었을 때, 되살아나면 확장을 다시 얻는다)
	//==============================================================================
	/**
	 * @private
	 */
	forgetGpuQueries() {
		this.#activeQuery = null;
		this.#activeScopePath = null;
		this.#segmentList = [];
		this.#pendingFrameList.length = 0;
		this.#queryPool.length = 0;
		this.#scopeStack.length = 0;
		this.#timerQueryExtension = null;
		this.#isExtensionLookupNeeded = true;
	}

	//==============================================================================
	// 그리기 수 세기. (툰 렌더러가 드로우 콜마다 부른다)
	//==============================================================================
	/**
	 * @param { number } indexCount 그 드로우 콜의 삼각형 번호 수.
	 * @param { number } instanceCount 인스턴스 수. (0 이면 보통 그리기)
	 */
	countDraw(indexCount, instanceCount) {
		const triangleCount = System.Math.floor(indexCount / 3) * System.Math.max(instanceCount, 1);
		this.#drawCallCount += 1;
		this.#triangleCount += triangleCount;
	}

	//==============================================================================
	// 2D 의 지난 프레임 그리기 수 받기. (Graphic.beginFrameStatistics 가 넘긴다)
	//==============================================================================
	/**
	 * @param { number } drawCallCount 지난 프레임의 2D 드로우 콜.
	 * @param { number } triangleCount 지난 프레임의 2D 삼각형.
	 */
	recordTwoDimensionalDrawCounts(drawCallCount, triangleCount) {
		this.#lastFrameDrawCallCount2D = drawCallCount;
		this.#lastFrameTriangleCount2D = triangleCount;
	}

	//==============================================================================
	// 재기 결과 읽기.
	//==============================================================================
	/**
	 * @returns { object } 프레임 프로파일. (Engine.readFrameProfile 이 돌려주는 꼴)
	 */
	readProfile() {
		const isGpuTimerSupported = this.#timerQueryExtension !== null;
		const gpuScopeList = [];
		if (isGpuTimerSupported) {
			for (let scopeIndex = 0; scopeIndex < this.#scopeNameList.length; ++scopeIndex) {
				gpuScopeList.push({
					name: this.#scopeNameList[scopeIndex],
					totalTime: this.#scopeTotalWindowList[scopeIndex].readStatistics(),
					selfTime: this.#scopeSelfWindowList[scopeIndex].readStatistics(),
				});
			}
		}
		return {
			frameTime: this.#frameTimeWindow.readStatistics(),
			cpuTime: this.#cpuTimeWindow.readStatistics(),
			updateTime: this.#updateTimeWindow.readStatistics(),
			drawTime: this.#drawTimeWindow.readStatistics(),
			isGpuTimerSupported: isGpuTimerSupported,
			gpuTime: isGpuTimerSupported ? gpuScopeList[0].totalTime : null,
			gpuScopeList: gpuScopeList,
			drawCallCount: this.#lastFrameDrawCallCount2D + this.#lastFrameDrawCallCount3D,
			triangleCount: this.#lastFrameTriangleCount2D + this.#lastFrameTriangleCount3D,
		};
	}

	//==============================================================================
	// 놓기. (열린 질의를 닫고 질의를 모두 지운다, detach 가 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	release() {
		this.#isAttached = false;
		this.#isFrameActive = false;
		this.#isGpuFrameActive = false;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (webGL2RenderingContext.isContextLost() || this.#timerQueryExtension === null) {
			this.forgetGpuQueries();
			return;
		}
		if (this.#activeQuery !== null) {
			webGL2RenderingContext.endQuery(this.#timerQueryExtension.TIME_ELAPSED_EXT);
			webGL2RenderingContext.deleteQuery(this.#activeQuery);
		}
		for (const segment of this.#segmentList) {
			webGL2RenderingContext.deleteQuery(segment.query);
		}
		for (const pendingFrame of this.#pendingFrameList) {
			for (const segment of pendingFrame.segmentList) {
				webGL2RenderingContext.deleteQuery(segment.query);
			}
		}
		for (const query of this.#queryPool) {
			webGL2RenderingContext.deleteQuery(query);
		}
		this.forgetGpuQueries();
	}
}


//==============================================================================
// 프레임 프로파일을 줄 글로. (정보창과 찍기 모드 콘솔 줄이 같이 쓴다, 시간은 가운데값 / 90 % 값 / 최대값 밀리초)
//==============================================================================
/**
 * @param { object } frameProfile Engine.readFrameProfile 의 값.
 * @returns { Array<string> } 줄 글 목록.
 */
export function readFrameProfileTextList(frameProfile) {
	const formatStatistics = (statistics) => {
		return `${statistics.median.toFixed(2)} / ${statistics.percentile90.toFixed(2)} / ${statistics.maximum.toFixed(2)}`;
	};
	const textList = [];
	textList.push(`frameProfile: ${frameProfile.cpuTime.sampleCount} frames (median / 90% / max ms)`);
	textList.push(`frame: ${formatStatistics(frameProfile.frameTime)}`);
	textList.push(`cpu: ${formatStatistics(frameProfile.cpuTime)}`);
	textList.push(`update: ${formatStatistics(frameProfile.updateTime)}`);
	textList.push(`draw: ${formatStatistics(frameProfile.drawTime)}`);
	if (frameProfile.gpuTime !== null) {
		textList.push(`gpu: ${formatStatistics(frameProfile.gpuTime)}`);
		for (let scopeIndex = 1; scopeIndex < frameProfile.gpuScopeList.length; ++scopeIndex) {
			const gpuScope = frameProfile.gpuScopeList[scopeIndex];
			textList.push(`gpu.${gpuScope.name}: ${formatStatistics(gpuScope.totalTime)}`);
		}
	}
	else {
		textList.push(`gpu: not supported`);
	}
	textList.push(`drawCalls: ${frameProfile.drawCallCount}`);
	textList.push(`triangles: ${frameProfile.triangleCount}`);
	return textList;
}
