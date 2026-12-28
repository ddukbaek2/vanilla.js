//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { JOINT_BLOCK_NAME, JOINT_BLOCK_BINDING } from "../core/graphic/shaderprogram.js";


//==============================================================================
// 뼈 행렬 유니폼 블록. (버텍스 셰이더의 jointMatrices 를 기본 블록 유니폼이 아닌 유니폼 블록으로 넘긴다)
//==============================================================================


/**
 * @example <caption>대체 스키닝 버텍스 셰이더에 뼈 행렬 블록 끼우기</caption>
 * import { JOINT_BLOCK_GLSL, JOINT_BLOCK_MAXIMUM } from "./vanilla.js";
 * const vertexShaderSource = `#version 300 es
 * layout(location = 0) in vec3 vertexPosition;
 * layout(location = 5) in vec4 vertexJoints;
 * layout(location = 6) in vec4 vertexWeights;
 * ${JOINT_BLOCK_GLSL}
 * void main() {
 * 	mat4 skinMatrix = vertexWeights.x * jointMatrices[int(vertexJoints.x)] + vertexWeights.y * jointMatrices[int(vertexJoints.y)];
 * 	gl_Position = skinMatrix * vec4(vertexPosition, 1.0);
 * }`;
 * console.log(vertexShaderSource.includes("uniform JointBlock"), JOINT_BLOCK_MAXIMUM);
 */

//==============================================================================
// 전역 상수 목록.
//==============================================================================
/** 뼈 행렬 블록의 뼈 최대 수. (툰 렌더러 TOON_MAXIMUM_JOINTS 와 스키닝 렌더러가 같다) */
export const JOINT_BLOCK_MAXIMUM = 96;

// 모프 가중치 배열의 vec4 칸 수. (MORPH_TARGET_MAXIMUM 96 개를 네 개씩)
export const MORPH_WEIGHT_VECTOR_COUNT = 24;

/**
 * 버텍스 셰이더에 끼우는 뼈 행렬 블록 선언.
 * - 뼈 행렬 96 개는 vec4 384 칸이라 WebGL2 가 보장하는 최소 정점 유니폼 256 칸을 넘는다. 유니폼 블록은 따로 센다(MAX_UNIFORM_BLOCK_SIZE 최소 16384 바이트, 이 블록은 6144 바이트).
 * - 모바일에서 유니티는 스키닝 행렬을 상수 버퍼(GPU 스키닝)로, 언리얼은 뼈 버퍼를 읽어 넘기는 것과 같은 길이다.
 * - 인스턴스 이름이 없어 셰이더 본문은 jointMatrices[번호] 그대로 쓴다. 바인딩 자리는 ShaderProgram 이 링크 뒤에 JOINT_BLOCK_BINDING 으로 묶는다.
 * - SkinnedModelRenderer 에 대체 버텍스 셰이더를 줄 때는 uniform mat4 jointMatrices[96] 대신 이 선언을 끼운다.
 */
export const JOINT_BLOCK_GLSL = `layout(std140) uniform ${JOINT_BLOCK_NAME} {
	mat4 jointMatrices[${JOINT_BLOCK_MAXIMUM}];
};`;

// 버퍼 모음의 자리를 다른 모형에게 넘기기까지 쓰이지 않은 프레임 수. (beginFrame 의 수, 한 프레임을 여러 번 나눠 그려도 넘지 않을 만큼)
const JOINT_BLOCK_IDLE_FRAME_COUNT = 16;

// 컨텍스트마다 살아 있는 뼈 행렬 블록 버퍼. (지은 차례, 지운 것은 뺀다, 바인딩 자리를 비우지 않게 지울 때 남은 것을 다시 묶는다)
const liveBufferTable = new System.WeakMap();


//==============================================================================
// 뼈 행렬 블록 버퍼. (컨텍스트마다 렌더러가 하나씩 갖는다, std140 의 mat4 는 열 우선 vec4 넷이라 Float32Array 16 개가 그대로 들어간다)
//==============================================================================
export class JointBlockBuffer extends System.Object {
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLBuffer | null } */ #buffer;
	/** @private @type { Float32Array } */ #lastValues; // 마지막으로 올린 값. (같으면 올리지 않는다)
	/** @private @type { number } */ #lastCount; // 마지막으로 올린 수. (0 이면 아직 안 올림)

	//==============================================================================
	// 생성. (버퍼 하나를 짓는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#buffer = webGL2RenderingContext.createBuffer();
		this.#lastValues = new System.Float32Array(JOINT_BLOCK_MAXIMUM * 16);
		this.#lastCount = 0;
		const previousBuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNIFORM_BUFFER_BINDING);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, this.#buffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.UNIFORM_BUFFER, JOINT_BLOCK_MAXIMUM * 64, webGL2RenderingContext.DYNAMIC_DRAW);
		// 뼈대가 아닌 그리기도 프로그램이 JointBlock 을 쓰는 것으로 잡히므로(셰이더가 분기 안에서 읽어도 블록은 쓰는 것) 바인딩 자리에 버퍼가 늘 묶여 있어야 한다. (안 묶이면 그리기가 INVALID_OPERATION)
		webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, JOINT_BLOCK_BINDING, this.#buffer);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, previousBuffer);
		let liveBufferList = liveBufferTable.get(webGL2RenderingContext);
		if (liveBufferList === undefined) {
			liveBufferList = [];
			liveBufferTable.set(webGL2RenderingContext, liveBufferList);
		}
		liveBufferList.push(this);
	}

	//==============================================================================
	// 뼈 행렬 올리고 바인딩 자리에 묶기. (JOINT_BLOCK_MAXIMUM 개를 넘는 뒤쪽은 버린다, 같은 값이면 올리지 않고 묶기만 한다)
	//==============================================================================
	/**
	 * @param { Float32Array } values 뼈 행렬의 수. (16 의 배수)
	 */
	upload(values) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const count = System.Math.floor(System.Math.min(values.length, JOINT_BLOCK_MAXIMUM * 16) / 16) * 16;
		const lastValues = this.#lastValues;
		let isSame = count === this.#lastCount;
		for (let index = 0; isSame && index < count; ++index) {
			isSame = lastValues[index] === values[index];
		}
		webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, JOINT_BLOCK_BINDING, this.#buffer);
		if (isSame) {
			return;
		}
		const source = values.length === count ? values : values.subarray(0, count);
		webGL2RenderingContext.bufferSubData(webGL2RenderingContext.UNIFORM_BUFFER, 0, source);
		lastValues.set(source);
		this.#lastCount = count;
	}

	//==============================================================================
	// 바인딩 자리에 묶기. (올리지 않고 JOINT_BLOCK_BINDING 자리에 이 버퍼만 묶는다)
	//==============================================================================
	bind() {
		this.#webGL2RenderingContext.bindBufferBase(this.#webGL2RenderingContext.UNIFORM_BUFFER, JOINT_BLOCK_BINDING, this.#buffer);
	}

	//==============================================================================
	// 지우기.
	// - 바인딩 자리에 묶인 버퍼를 지우면 GL 이 그 자리를 비운다. 그러면 JointBlock 을 쓰는 다른 렌더러의 그리기(뼈대가 아닌 것도)가 INVALID_OPERATION 이라,
	//   같은 컨텍스트에 남은 버퍼가 있으면 가장 늦게 지은 것을 그 자리에 다시 묶는다. (자리에 다른 버퍼가 묶여 있으면 건드리지 않는다)
	//==============================================================================
	destroy() {
		if (this.#buffer === null) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.deleteBuffer(this.#buffer);
		this.#buffer = null;
		const liveBufferList = liveBufferTable.get(webGL2RenderingContext);
		if (liveBufferList === undefined) {
			return;
		}
		const bufferIndex = liveBufferList.indexOf(this);
		if (bufferIndex >= 0) {
			liveBufferList.splice(bufferIndex, 1);
		}
		if (liveBufferList.length === 0 || webGL2RenderingContext.isContextLost()) {
			return;
		}
		const boundBuffer = webGL2RenderingContext.getIndexedParameter(webGL2RenderingContext.UNIFORM_BUFFER_BINDING, JOINT_BLOCK_BINDING);
		if (boundBuffer === null) {
			// 컨텍스트를 잃었다 되살린 뒤에는 지우지 않고 버린 렌더러의 버퍼가 목록에 남는다. 새 컨텍스트의 것이 아니라 묶을 수 없으니 뺀다.
			while (liveBufferList.length > 0 && !webGL2RenderingContext.isBuffer(liveBufferList[liveBufferList.length - 1].#buffer)) {
				liveBufferList.pop();
			}
			if (liveBufferList.length > 0) {
				liveBufferList[liveBufferList.length - 1].bind();
			}
		}
	}
}


//==============================================================================
// 스킨 모형마다 하나씩 나눠 쓰는 뼈 행렬 블록 버퍼 모음. (렌더러가 하나 갖는다)
// - 그리기 줄은 재질 차례로 그려 모형 여럿의 드로어블이 섞인다. 버퍼가 하나면 그리기마다 뼈 행렬을 다시 올리지만, 모형마다 버퍼가 있으면 몸, 그림자, 깊이 먼저 그리기를 다 합쳐 자세가 바뀐 프레임에 한 번만 올린다.
// - 한동안 쓰이지 않은 자리는 새 모형이 이어 쓴다. 그래서 GPU 메모리는 함께 그린 스킨 모형 수 x 6144 바이트다.
//==============================================================================
export class JointBlockBufferPool extends System.Object {
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { { key: Float32Array, frameNumber: number, buffer: JointBlockBuffer }[] } */ #slotList; // 자리 목록. (key 는 이 자리를 쓰는 뼈 행렬 배열)
	/** @private @type { Map<Float32Array, object> } */ #slotTable; // 뼈 행렬 배열마다의 자리.

	//==============================================================================
	// 생성. (버퍼는 그릴 때 짓는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#slotList = [];
		this.#slotTable = new System.Map();
	}

	//==============================================================================
	// 뼈 행렬 올리고 바인딩 자리에 묶기. (그 배열의 자리에 앞서 올린 값과 같으면 묶기만 한다)
	//==============================================================================
	/**
	 * @param { Float32Array } values 모형의 뼈 행렬 배열. (모형이 사는 동안 같은 배열)
	 * @param { number } frameNumber 지금 프레임 번호.
	 */
	upload(values, frameNumber) {
		let slot = this.#slotTable.get(values);
		if (slot === undefined) {
			slot = this.#slotList.find((idleSlot) => idleSlot.frameNumber + JOINT_BLOCK_IDLE_FRAME_COUNT < frameNumber);
			if (slot === undefined) {
				slot = { key: values, frameNumber: frameNumber, buffer: new JointBlockBuffer(this.#webGL2RenderingContext) };
				this.#slotList.push(slot);
			}
			else {
				this.#slotTable.delete(slot.key);
				slot.key = values;
			}
			this.#slotTable.set(values, slot);
		}
		slot.frameNumber = frameNumber;
		slot.buffer.upload(values);
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		for (const slot of this.#slotList) {
			slot.buffer.destroy();
		}
		this.#slotList.length = 0;
		this.#slotTable.clear();
	}
}
