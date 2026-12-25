//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { WebGLStateCache } from "./webglstatecache.js";


//==============================================================================
// 엔진이 이름으로 정한 유니폼 블록의 바인딩 자리. (링크한 프로그램에 이 이름의 블록이 있으면 이 자리에 묶는다)
// - 뼈 행렬 같은 큰 배열은 기본 블록 유니폼 한도(WebGL2 가 보장하는 최솟값 MAX_VERTEX_UNIFORM_VECTORS 256 칸)에 들지 않아 유니폼 블록으로 넘긴다.
//   (툰 재질 블록 0, 바깥선 블록 1, 프레임 블록 2 는 툰 렌더러가 따로 묶는다)
// - 환경광 블록은 환경맵을 받는 셰이더의 확산 바탕빛과 반사 설정이다. (graphics3d/environmentlight.js)
//==============================================================================
export const JOINT_BLOCK_NAME = "JointBlock";
export const JOINT_BLOCK_BINDING = 3;
export const ENVIRONMENT_BLOCK_NAME = "EnvironmentLight";
export const ENVIRONMENT_BLOCK_BINDING = 4;

//==============================================================================
// 링크가 끝났다는 것을 아직 모르는 채 지우기를 미룬 프로그램. (컨텍스트 → 프로그램 배열, ShaderProgram.deleteProgramAfterLink)
//==============================================================================
const deferredProgramDeletionTable = new System.WeakMap();

//==============================================================================
// 셰이더 짓기 실패 알리기. (엔진이 짓는 프로그램이 실패해 건너뛰기로 할 때 부른다)
// - 컨텍스트를 이미 잃은 뒤의 실패는 셰이더 탓이 아니다. 알리지 않고 거짓을 돌려, 부른 쪽이 실패를 기억하지 않고 되살린 뒤 다시 짓게 한다.
// - 그 밖의 실패는 엔진 오류 길(addGraphicErrorListener)로 { kind, name, error } 를 한 번 알리고 참을 돌려 기억하게 한다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext 프로그램을 짓던 컨텍스트.
 * @param { string } name 짓지 못한 것의 이름.
 * @param { unknown } error 던져진 오류.
 * @returns { boolean } 셰이더 탓이라 실패를 기억해도 되면 참. (컨텍스트를 잃은 탓이면 거짓)
 */
export function reportShaderBuildFailure(webGL2RenderingContext, name, error) {
	if (webGL2RenderingContext.isContextLost()) {
		return false;
	}
	const engine = System.vanillaEngine;
	if (engine !== undefined && engine !== null && typeof engine.dispatchGraphicError === "function") {
		engine.dispatchGraphicError({ kind: "shaderBuildFailed", name: name, error: error });
	}
	return true;
}


//==============================================================================
// 셰이더 프로그램.
// - 버텍스/프래그먼트 셰이더의 컴파일과 링크, 로케이션 캐시를 담당.
//==============================================================================
/**
 * @example <caption>셰이더를 바꿔 끼워 흑백으로 그리기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, ShaderProgram } from "./build/vanilla.js";
 *
 * const VERTEX_SHADER_SOURCE = `#version 300 es
 * in vec2 vertexPosition;
 * in vec2 vertexTextureCoordinate;
 * uniform mat3 projectionMatrix;
 * uniform mat3 modelMatrix;
 * out vec2 fragmentTextureCoordinate;
 * void main() {
 * 	vec3 transformedPosition = projectionMatrix * (modelMatrix * vec3(vertexPosition, 1.0));
 * 	gl_Position = vec4(transformedPosition.xy, 0.0, 1.0);
 * 	fragmentTextureCoordinate = vertexTextureCoordinate;
 * }
 * `;
 * const GRAY_FRAGMENT_SHADER_SOURCE = `#version 300 es
 * precision highp float;
 * in vec2 fragmentTextureCoordinate;
 * uniform sampler2D mainTexture;
 * uniform vec4 mainColor;
 * uniform float globalAlpha;
 * out vec4 outputColor;
 * void main() {
 * 	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate);
 * 	vec3 color = textureColor.rgb * mainColor.rgb;
 * 	float gray = dot(color, vec3(0.299, 0.587, 0.114));
 * 	float alpha = textureColor.a * mainColor.a * globalAlpha;
 * 	outputColor = vec4(vec3(gray) * mainColor.a * globalAlpha, alpha);
 * }
 * `;
 *
 * class MainScene extends Scene {
 * 	initialize(engine) {
 * 		const graphic = engine.getGraphic();
 * 		const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
 * 		const defaultShaderProgram = graphic.getShaderProgram();
 * 		const attributeLocationTable = {
 * 			vertexPosition: defaultShaderProgram.getAttributeLocation("vertexPosition"),
 * 			vertexTextureCoordinate: defaultShaderProgram.getAttributeLocation("vertexTextureCoordinate"),
 * 		};
 * 		this.grayShaderProgram = new ShaderProgram(webGL2RenderingContext, VERTEX_SHADER_SOURCE, GRAY_FRAGMENT_SHADER_SOURCE, attributeLocationTable);
 * 	}
 *
 * 	draw(graphic) {
 * 		super.draw(graphic);
 * 		graphic.setFillColor("#ff6600");
 * 		graphic.drawRect(Rect.create(60, 120, 200, 120));
 * 		graphic.setShaderProgramOverride(this.grayShaderProgram);
 * 		graphic.drawRect(Rect.create(380, 120, 200, 120));
 * 		graphic.setShaderProgramOverride(null);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class ShaderProgram extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLProgram } */ #program;
	/** @private @type { Map<string, GLint> } */ #attributeLocations;
	/** @private @type { Map<string, WebGLUniformLocation> } */ #uniformLocations;
	/** @private @type { WebGLShader | null } */ #pendingVertexShader; // 짓기를 맡긴 채 아직 끝내지 않은 셰이더. (맡기지 않았거나 끝냈으면 null)
	/** @private @type { WebGLShader | null } */ #pendingFragmentShader;
	/** @private @type { boolean } */ #isBuildCompleted; // 맡긴 짓기가 끝났다고 한 번 확인했는지. (끝남은 되돌지 않으니 다시 묻지 않는다)
	/** @private @type { object | null } */ #onDemandSources; // 처음 쓸 때 지을 소스. ({ vertexShaderSource, fragmentShaderSource, attributeLocationTable }, 지었으면 null)

	//==============================================================================
	// 생성.
	// - 컴파일이나 링크에 실패하면 그때까지 지은 셰이더와 프로그램을 지우고 오류를 던진다.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { string } vertexShaderSource 버텍스 셰이더 GLSL 소스.
	 * @param { string } fragmentShaderSource 프래그먼트 셰이더 GLSL 소스.
	 * @param { object | null } attributeLocationTable - 링크 전에 고정할 어트리뷰트 위치. ({ 이름: 위치 }, 다른 프로그램의 버텍스 어레이를 함께 쓸 때)
	 * @param { boolean } [isDeferred] - true 면 컴파일과 링크를 맡기기만 하고 결과는 확인하지 않는다. (기본 false, finishBuild 를 불러야 쓸 수 있다)
	 * @param { boolean } [isOnDemand] - true 면 생성 때 짓지 않고 프로그램 객체나 위치를 처음 찾을 때 그 자리에서 짓는다. (기본 false, 쓰일지 모르는 프로그램, 실패하면 그때 던진다)
	 */
	constructor(webGL2RenderingContext, vertexShaderSource, fragmentShaderSource, attributeLocationTable = null, isDeferred = false, isOnDemand = false) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#attributeLocations = new Map();
		this.#uniformLocations = new Map();
		this.#pendingVertexShader = null;
		this.#pendingFragmentShader = null;
		this.#isBuildCompleted = false;
		this.#onDemandSources = null;

		if (isOnDemand) {
			this.#onDemandSources = { vertexShaderSource: vertexShaderSource, fragmentShaderSource: fragmentShaderSource, attributeLocationTable: attributeLocationTable };
			this.#program = null;
			return;
		}
		if (isDeferred) {
			const vertexShader = webGL2RenderingContext.createShader(webGL2RenderingContext.VERTEX_SHADER);
			webGL2RenderingContext.shaderSource(vertexShader, vertexShaderSource);
			webGL2RenderingContext.compileShader(vertexShader);
			const fragmentShader = webGL2RenderingContext.createShader(webGL2RenderingContext.FRAGMENT_SHADER);
			webGL2RenderingContext.shaderSource(fragmentShader, fragmentShaderSource);
			webGL2RenderingContext.compileShader(fragmentShader);
			const program = webGL2RenderingContext.createProgram();
			webGL2RenderingContext.attachShader(program, vertexShader);
			webGL2RenderingContext.attachShader(program, fragmentShader);
			if (attributeLocationTable) {
				for (const attributeName in attributeLocationTable) {
					webGL2RenderingContext.bindAttribLocation(program, attributeLocationTable[attributeName], attributeName);
				}
			}
			webGL2RenderingContext.linkProgram(program);
			this.#pendingVertexShader = vertexShader;
			this.#pendingFragmentShader = fragmentShader;
			this.#program = program;
			return;
		}

		const vertexShader = this.createShader(webGL2RenderingContext.VERTEX_SHADER, vertexShaderSource);
		let fragmentShader = null;
		try {
			fragmentShader = this.createShader(webGL2RenderingContext.FRAGMENT_SHADER, fragmentShaderSource);
		}
		catch (error) {
			webGL2RenderingContext.deleteShader(vertexShader);
			throw error;
		}

		const program = webGL2RenderingContext.createProgram();
		webGL2RenderingContext.attachShader(program, vertexShader);
		webGL2RenderingContext.attachShader(program, fragmentShader);
		if (attributeLocationTable) {
			for (const attributeName in attributeLocationTable) {
				webGL2RenderingContext.bindAttribLocation(program, attributeLocationTable[attributeName], attributeName);
			}
		}
		webGL2RenderingContext.linkProgram(program);
		if (!webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.LINK_STATUS)) {
			const programError = webGL2RenderingContext.getProgramInfoLog(program);
			ShaderProgram.deleteProgramAfterLink(webGL2RenderingContext, program);
			webGL2RenderingContext.deleteShader(vertexShader);
			webGL2RenderingContext.deleteShader(fragmentShader);
			throw new Error(`ShaderProgram link failed: ${programError}`);
		}

		// 링크 후 셰이더 객체는 더 이상 필요 없음.
		webGL2RenderingContext.deleteShader(vertexShader);
		webGL2RenderingContext.deleteShader(fragmentShader);

		this.#program = program;
		this.bindKnownBlocks();
	}

	//==============================================================================
	// 엔진이 이름으로 정한 유니폼 블록 묶기. (링크 뒤에 한 번, 블록이 없으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	bindKnownBlocks() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const [blockName, blockBinding] of [[JOINT_BLOCK_NAME, JOINT_BLOCK_BINDING], [ENVIRONMENT_BLOCK_NAME, ENVIRONMENT_BLOCK_BINDING]]) {
			const blockIndex = webGL2RenderingContext.getUniformBlockIndex(this.#program, blockName);
			if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
				webGL2RenderingContext.uniformBlockBinding(this.#program, blockIndex, blockBinding);
			}
		}
	}

	//==============================================================================
	// 병렬 셰이더 컴파일 확장이 있는지. (KHR_parallel_shader_compile, 있으면 컴파일과 링크를 맡기고 주 스레드를 막지 않고 끝을 물을 수 있다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @returns { boolean } 있으면 true.
	 */
	static isParallelCompileSupported(webGL2RenderingContext) {
		return webGL2RenderingContext.getExtension("KHR_parallel_shader_compile") !== null;
	}

	//==============================================================================
	// 맡긴 짓기가 끝났는지. (맡기지 않았거나 이미 끝냈으면 true, 확장이 없으면 true, 물을 뿐 주 스레드를 막지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 끝났으면 true. (true 여도 finishBuild 로 결과를 확인해야 쓴다)
	 */
	isBuildComplete() {
		if (this.#pendingVertexShader === null) {
			return true;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const extension = webGL2RenderingContext.getExtension("KHR_parallel_shader_compile");
		if (extension === null) {
			return true;
		}
		if (this.#isBuildCompleted) {
			return true;
		}
		// 끝남을 묻는 일은 GPU 프로세스와 오가는 일이라 끝난 것은 다시 묻지 않는다.
		this.#isBuildCompleted = webGL2RenderingContext.getProgramParameter(this.#program, extension.COMPLETION_STATUS_KHR) === true;
		return this.#isBuildCompleted;
	}

	//==============================================================================
	// 맡긴 짓기 끝내기. (컴파일과 링크 결과를 확인한다, 안 끝났으면 끝날 때까지 기다린다, 맡기지 않았거나 이미 끝냈으면 아무것도 하지 않는다)
	// - 실패하면 셰이더와 프로그램을 지우고 오류를 던진다. (생성자와 같은 글)
	//==============================================================================
	finishBuild() {
		const vertexShader = this.#pendingVertexShader;
		if (vertexShader === null) {
			return;
		}
		const fragmentShader = this.#pendingFragmentShader;
		this.#pendingVertexShader = null;
		this.#pendingFragmentShader = null;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const program = this.#program;
		let errorMessage = null;
		if (!webGL2RenderingContext.getShaderParameter(vertexShader, webGL2RenderingContext.COMPILE_STATUS)) {
			errorMessage = `ShaderProgram compile failed: ${webGL2RenderingContext.getShaderInfoLog(vertexShader)}`;
		}
		else if (!webGL2RenderingContext.getShaderParameter(fragmentShader, webGL2RenderingContext.COMPILE_STATUS)) {
			errorMessage = `ShaderProgram compile failed: ${webGL2RenderingContext.getShaderInfoLog(fragmentShader)}`;
		}
		else if (!webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.LINK_STATUS)) {
			errorMessage = `ShaderProgram link failed: ${webGL2RenderingContext.getProgramInfoLog(program)}`;
		}
		webGL2RenderingContext.deleteShader(vertexShader);
		webGL2RenderingContext.deleteShader(fragmentShader);
		if (errorMessage !== null) {
			ShaderProgram.deleteProgramAfterLink(webGL2RenderingContext, program);
			throw new Error(errorMessage);
		}
		this.bindKnownBlocks();
	}

	//==============================================================================
	// 셰이더 객체 생성.
	//==============================================================================
	/**
	 * @param { GLenum } shaderType 셰이더 갈래. (VERTEX_SHADER 또는 FRAGMENT_SHADER)
	 * @param { string } shaderSource GLSL 소스.
	 * @returns { WebGLShader } 컴파일한 셰이더. (컴파일에 실패하면 오류를 던진다)
	 */
	createShader(shaderType, shaderSource) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shader = webGL2RenderingContext.createShader(shaderType);
		webGL2RenderingContext.shaderSource(shader, shaderSource);
		webGL2RenderingContext.compileShader(shader);
		if (!webGL2RenderingContext.getShaderParameter(shader, webGL2RenderingContext.COMPILE_STATUS)) {
			const shaderError = webGL2RenderingContext.getShaderInfoLog(shader);
			webGL2RenderingContext.deleteShader(shader);
			throw new Error(`ShaderProgram compile failed: ${shaderError}`);
		}

		return shader;
	}

	//==============================================================================
	// 프로그램 사용 시작. (컨텍스트의 상태 캐시가 이미 이 프로그램을 쓴다고 기억하면 다시 걸지 않는다)
	//==============================================================================
	useProgram() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const program = this.getProgram();
		const stateCache = WebGLStateCache.find(webGL2RenderingContext);
		if (stateCache !== null && stateCache.isProgramInUse(program)) {
			return;
		}
		webGL2RenderingContext.useProgram(program);
	}

	//==============================================================================
	// 어트리뷰트 로케이션 반환. (캐시)
	//==============================================================================
	/**
	 * @param { string } attributeName 어트리뷰트 이름.
	 * @returns { GLint } 어트리뷰트 위치. (없으면 -1)
	 */
	getAttributeLocation(attributeName) {
		if (this.#attributeLocations.has(attributeName)) {
			return this.#attributeLocations.get(attributeName);
		}

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const program = this.getProgram();
		const attributeLocation = webGL2RenderingContext.getAttribLocation(program, attributeName);
		this.#attributeLocations.set(attributeName, attributeLocation);
		return attributeLocation;
	}

	//==============================================================================
	// 유니폼 로케이션 반환. (캐시)
	//==============================================================================
	/**
	 * @param { string } uniformName 유니폼 이름.
	 * @returns { WebGLUniformLocation } 유니폼 위치. (없으면 null)
	 */
	getUniformLocation(uniformName) {
		if (this.#uniformLocations.has(uniformName)) {
			return this.#uniformLocations.get(uniformName);
		}

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const program = this.getProgram();
		const uniformLocation = webGL2RenderingContext.getUniformLocation(program, uniformName);
		this.#uniformLocations.set(uniformName, uniformLocation);
		return uniformLocation;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 렌더링 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 프로그램 객체 반환.
	//==============================================================================
	/**
	 * @returns { WebGLProgram } 링크한 프로그램 객체.
	 */
	getProgram() {
		if (this.#onDemandSources !== null) {
			const sources = this.#onDemandSources;
			this.#program = new ShaderProgram(this.#webGL2RenderingContext, sources.vertexShaderSource, sources.fragmentShaderSource, sources.attributeLocationTable).#program;
			this.#onDemandSources = null;
		}
		return this.#program;
	}

	//==============================================================================
	// 지우기. (쓰는 중인 프로그램이면 먼저 풀고, 맡긴 짓기가 남았으면 그 셰이더도 지운다)
	// - GL 은 쓰는 중인 프로그램을 지워도 다른 프로그램을 쓰게 할 때까지 쓰는 프로그램(CURRENT_PROGRAM)으로 남겨 두고,
	//   지운 프로그램을 다시 쓰게 하면 INVALID_OPERATION 이다. (OpenGL ES 3.0 명세 DeleteProgram 의 늦춘 지우기, WebGL 2.0 은 지운 객체를 쓰면 INVALID_OPERATION)
	//   그래서 그리기 앞에 쓰는 프로그램을 적어 두었다 뒤에 되돌리는 쪽(ToonRenderer, ScreenOutline, ToonVfx)이 다음 프레임에 지운 프로그램을 다시 건다.
	//   지우기 앞에 useProgram(null) 로 풀어 둔다. (bgfx 의 ProgramGL::destroy 와 같은 꼴, 상태 캐시도 null 을 기억한다)
	// - 쓰는 프로그램은 상태 캐시가 있으면 GL 에 묻지 않고 읽는다.
	// - 병렬 셰이더 컴파일 확장을 켠 컨텍스트에서 링크가 끝났다는 것을 아직 모르면 GL 의 지우기는 끝난 뒤로 미룬다. (deleteProgramAfterLink, 이 객체는 바로 못 쓰게 된다)
	//==============================================================================
	/**
	 * @example <caption>쓰던 프로그램을 지운 뒤에도 쓰는 프로그램이 지운 것으로 남지 않는다</caption>
	 * import { ShaderProgram } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const vertexShaderSource = "#version 300 es\nvoid main() {\n\tgl_Position = vec4(0.0, 0.0, 0.0, 1.0);\n}\n";
	 * const fragmentShaderSource = "#version 300 es\nprecision highp float;\nout vec4 outputColor;\nvoid main() {\n\toutputColor = vec4(1.0);\n}\n";
	 * const shaderProgram = new ShaderProgram(webGL2RenderingContext, vertexShaderSource, fragmentShaderSource);
	 * shaderProgram.useProgram();
	 * shaderProgram.destroy();
	 * const currentProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
	 * console.log(currentProgram === null);
	 */
	destroy() {
		if (this.#onDemandSources !== null) {
			this.#onDemandSources = null; // 아직 짓지 않았으면 지울 것이 없다.
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const program = this.getProgram();
		const currentProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		if (currentProgram === program) {
			webGL2RenderingContext.useProgram(null);
		}
		if (this.#pendingVertexShader !== null) {
			webGL2RenderingContext.deleteShader(this.#pendingVertexShader);
			webGL2RenderingContext.deleteShader(this.#pendingFragmentShader);
			this.#pendingVertexShader = null;
			this.#pendingFragmentShader = null;
		}
		ShaderProgram.deleteProgramAfterLink(webGL2RenderingContext, program);
	}

	//==============================================================================
	// 프로그램 지우기. (병렬 셰이더 컴파일 확장을 켠 컨텍스트에서 링크가 끝났다는 것을 아직 모르면 끝난 뒤로 미룬다)
	// - 크롬은 KHR_parallel_shader_compile 을 켠 컨텍스트에서 링크마다 GPU 프로세스에 링크가 끝났는지 묻는 쿼리를 걸고, 끝날 때까지 다시 묻는다.
	//   크롬 158 은 그 사이 프로그램이 지워지면 지운 프로그램의 링크 결과와 정보를 읽어 GL_INVALID_VALUE(glGetProgramiv: Program object expected)를 남기고,
	//   다음 getError 가 그것을 돌려준다. (gles2_cmd_decoder_passthrough.cc ProcessQueries 의 GL_PROGRAM_COMPLETION_QUERY_CHROMIUM 갈래가 지운 프로그램을
	//   끝난 것으로 보고 읽는다, 블링크 158 의 deleteProgram 은 그 쿼리를 지우지 않는다)
	//   그래서 짓기를 맡긴 채(병렬 컴파일 중) 지우면 지운 쪽과 상관없는 다음 그리기에서 오류가 난다.
	// - COMPLETION_STATUS_KHR 이 참이면 블링크가 그 쿼리의 결과를 받은 것이라 GPU 프로세스가 더 묻지 않는다. 그때 지운다. (ShaderWarmer.update 와 같은 꼴)
	// - 미룬 것은 프레임마다 다시 묻고 끝난 것부터 지운다. 확장이 없거나 컨텍스트를 잃었으면 바로 지운다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 프로그램을 지은 컨텍스트.
	 * @param { WebGLProgram } program 지울 프로그램. (쓰는 프로그램이 아니어야 한다, 미룬 뒤 쓰는 프로그램이 되어 있으면 지울 때 푼다)
	 * @returns { boolean } 바로 지웠으면 true, 미뤘으면 false.
	 * @private
	 */
	static deleteProgramAfterLink(webGL2RenderingContext, program) {
		if (ShaderProgram.isLinkSettled(webGL2RenderingContext, program)) {
			webGL2RenderingContext.deleteProgram(program);
			return true;
		}
		let programList = deferredProgramDeletionTable.get(webGL2RenderingContext);
		if (programList === undefined) {
			programList = [];
			deferredProgramDeletionTable.set(webGL2RenderingContext, programList);
		}
		programList.push(program);
		if (programList.length === 1) {
			ShaderProgram.scheduleDeferredDeletion(webGL2RenderingContext);
		}
		return false;
	}

	//==============================================================================
	// 링크 결과를 브라우저가 받았는지. (확장이 없거나 컨텍스트를 잃었으면 true, 물을 뿐 주 스레드를 막지 않는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 프로그램을 지은 컨텍스트.
	 * @param { WebGLProgram } program 물을 프로그램.
	 * @returns { boolean } 받았으면 true.
	 * @private
	 */
	static isLinkSettled(webGL2RenderingContext, program) {
		if (webGL2RenderingContext.isContextLost()) {
			return true;
		}
		const extension = webGL2RenderingContext.getExtension("KHR_parallel_shader_compile");
		if (extension === null) {
			return true;
		}
		const completionStatus = extension.COMPLETION_STATUS_KHR;
		return webGL2RenderingContext.getProgramParameter(program, completionStatus) === true;
	}

	//==============================================================================
	// 미룬 지우기를 다음 프레임에 걸기. (다 지울 때까지 프레임마다 다시 건다, 화면이 없으면 16 밀리초 뒤)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 미룬 프로그램의 컨텍스트.
	 * @private
	 */
	static scheduleDeferredDeletion(webGL2RenderingContext) {
		const step = () => {
			if (!ShaderProgram.deleteSettledPrograms(webGL2RenderingContext)) {
				ShaderProgram.scheduleDeferredDeletion(webGL2RenderingContext);
			}
		};
		if (typeof System.requestAnimationFrame === "function") {
			System.requestAnimationFrame(step);
		}
		else {
			System.setTimeout(step, 16);
		}
	}

	//==============================================================================
	// 미룬 프로그램 가운데 링크 결과를 받은 것 지우기. (쓰는 프로그램이 되어 있으면 먼저 푼다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 미룬 프로그램의 컨텍스트.
	 * @returns { boolean } 다 지웠으면 true.
	 * @private
	 */
	static deleteSettledPrograms(webGL2RenderingContext) {
		const programList = deferredProgramDeletionTable.get(webGL2RenderingContext);
		if (programList === undefined) {
			return true;
		}
		for (let index = 0; index < programList.length;) {
			const program = programList[index];
			if (!ShaderProgram.isLinkSettled(webGL2RenderingContext, program)) {
				index += 1;
				continue;
			}
			const currentProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			if (currentProgram === program) {
				webGL2RenderingContext.useProgram(null);
			}
			webGL2RenderingContext.deleteProgram(program);
			programList.splice(index, 1);
		}
		if (programList.length > 0) {
			// 그리지 않는 프레임에도 GPU 프로세스가 링크와 쿼리를 나아가게 명령을 보낸다.
			webGL2RenderingContext.flush();
			return false;
		}
		deferredProgramDeletionTable.delete(webGL2RenderingContext);
		return true;
	}
}
