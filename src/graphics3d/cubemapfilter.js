//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ShaderProgram } from "../core/graphic/shaderprogram.js";
import { PROCEDURAL_SKY_GLSL } from "./proceduralsky.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 텍셀 하나를 거를 때의 표본 수. (방향마다 넓이에 맞는 밉을 읽으므로 적은 표본으로도 고르다, WebGL2 가 보장하는 조각 유니폼 224 칸 안)
export const CUBE_MAP_FILTER_SAMPLE_COUNT = 128;

// 표본의 넓이보다 더 흐린 밉을 읽는 몫. (밉 단위, 크면 매끈하지만 거친 단계의 명암이 줄고 작으면 해 같은 밝은 점이 표본마다 얼룩진다, 정확한 적분과 견줘 고른 값)
const FILTER_LEVEL_BIAS = 0.5;

// 거른 큐브의 가장 작은 밉 한 변. (가장 거친 단계도 이만큼은 둔다)
const FILTERED_MINIMUM_SIZE = 8;

// 표면 거칠기의 아래 끝. (litshader, meshshaders 의 clamp 와 같은 값, 이보다 매끈한 면은 거르지 않은 밉 0 을 읽는다)
export const REFLECTION_MINIMUM_ROUGHNESS = 0.045;

// 큐브맵 한 면을 채우는 삼각형. (어트리뷰트 없이, 뷰포트 전체)
const FACE_VERTEXSHADER_SOURCE = `#version 300 es
out vec2 facePosition;
void main() {
	facePosition = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
	gl_Position = vec4(facePosition, 0.0, 1.0);
}
`;

// 면 안의 자리 → 방향. (OpenGL 큐브맵의 면과 s, t, sphericalharmonics.js 의 readCubeFaceDirection 과 같은 셈)
const FACE_DIRECTION_GLSL = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp samplerCube;
in vec2 facePosition;
uniform int face;
out vec4 fragmentColor;
vec3 readFaceDirection() {
	float s = facePosition.x;
	float t = facePosition.y;
	vec3 direction = vec3(-s, -t, -1.0);
	if (face == 0) {
		direction = vec3(1.0, -t, -s);
	}
	else if (face == 1) {
		direction = vec3(-1.0, -t, s);
	}
	else if (face == 2) {
		direction = vec3(s, 1.0, t);
	}
	else if (face == 3) {
		direction = vec3(s, -1.0, -t);
	}
	else if (face == 4) {
		direction = vec3(s, -t, 1.0);
	}
	return normalize(direction);
}
`;

// 정거 원통 그림의 자리. (그림 가운데가 -z, 오른쪽이 +x, 첫 줄이 +y)
export const EQUIRECTANGULAR_GLSL = `vec2 readEquirectangularUv(vec3 direction) {
	float depth = abs(direction.x) + abs(direction.z) < 0.0000001 ? 1.0 : -direction.z;
	return vec2(0.5 + atan(direction.x, depth) * 0.15915494309, 0.5 - asin(clamp(direction.y, -1.0, 1.0)) * 0.31830988618);
}
`;

const EQUIRECTANGULAR_FRAGMENTSHADER_SOURCE = `${FACE_DIRECTION_GLSL}uniform sampler2D sourceTexture;
uniform float sourceLevel;
${EQUIRECTANGULAR_GLSL}void main() {
	fragmentColor = vec4(min(textureLod(sourceTexture, readEquirectangularUv(readFaceDirection()), sourceLevel).rgb, vec3(65000.0)), 1.0);
}
`;

const CUBE_FRAGMENTSHADER_SOURCE = `${FACE_DIRECTION_GLSL}uniform samplerCube sourceTexture;
uniform float sourceLevel;
uniform float sourceDepthScale;
void main() {
	vec3 direction = readFaceDirection();
	fragmentColor = vec4(textureLod(sourceTexture, vec3(direction.xy, direction.z * sourceDepthScale), sourceLevel).rgb, 1.0);
}
`;

const SKY_FRAGMENTSHADER_SOURCE = `${FACE_DIRECTION_GLSL}${PROCEDURAL_SKY_GLSL}void main() {
	fragmentColor = vec4(readProceduralSky(readFaceDirection(), 0.0), 1.0);
}
`;

// GGX 거르기. (표본 방향과 밉은 CPU 가 한 번 셈해 넘긴다, filterSamples 의 xyz 는 노멀이 +z 인 틀의 빛 방향, w 는 읽을 밉)
const FILTER_BODY_GLSL = `uniform samplerCube sourceTexture;
uniform vec4 filterSamples[${CUBE_MAP_FILTER_SAMPLE_COUNT}];
uniform int filterSampleCount;
void main() {
	vec3 normal = readFaceDirection();
	vec3 up = abs(normal.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
	vec3 tangent = normalize(cross(up, normal));
	vec3 bitangent = cross(normal, tangent);
	vec3 colorSum = vec3(0.0);
	float weightSum = 0.0;
	for (int index = 0; index < filterSampleCount; ++index) {
		vec4 filterSample = filterSamples[index];
		vec3 direction = tangent * filterSample.x + bitangent * filterSample.y + normal * filterSample.z;
		colorSum += textureLod(sourceTexture, direction, filterSample.w).rgb * filterSample.z;
		weightSum += filterSample.z;
	}
	fragmentColor = vec4(colorSum / weightSum, 1.0);
}
`;
const FILTER_FRAGMENTSHADER_SOURCE = `${FACE_DIRECTION_GLSL}${FILTER_BODY_GLSL}`;

// 팔면체 판의 자리 → 방향. (둘레의 한 텍셀은 판을 넘어 접힌 자리의 방향이라 쌍선형이 이음매 없이 이어진다, 위(+y)가 판의 가운데다)
const OCTAHEDRAL_DIRECTION_GLSL = `#version 300 es
precision highp float;
precision highp samplerCube;
in vec2 facePosition;
uniform float octahedralSize;
out vec4 fragmentColor;
vec3 readFaceDirection() {
	vec2 position = facePosition * octahedralSize / (octahedralSize - 2.0);
	if (abs(position.x) > 1.0) {
		position = vec2(sign(position.x) * 2.0 - position.x, -position.y);
	}
	if (abs(position.y) > 1.0) {
		position = vec2(-position.x, sign(position.y) * 2.0 - position.y);
	}
	vec3 direction = vec3(position.x, 1.0 - abs(position.x) - abs(position.y), position.y);
	if (direction.y < 0.0) {
		direction.xz = (1.0 - abs(direction.zx)) * vec2(direction.x >= 0.0 ? 1.0 : -1.0, direction.z >= 0.0 ? 1.0 : -1.0);
	}
	return normalize(direction);
}
`;
const OCTAHEDRAL_COPY_FRAGMENTSHADER_SOURCE = `${OCTAHEDRAL_DIRECTION_GLSL}uniform samplerCube sourceTexture;
void main() {
	fragmentColor = vec4(textureLod(sourceTexture, readFaceDirection(), 0.0).rgb, 1.0);
}
`;
const OCTAHEDRAL_FILTER_FRAGMENTSHADER_SOURCE = `${OCTAHEDRAL_DIRECTION_GLSL}${FILTER_BODY_GLSL}`;


//==============================================================================
// 큐브맵 그리기와 거르기. (정거 원통 그림이나 큐브나 절차 하늘을 큐브의 면에 그리고, 거칠기마다 GGX 로 거른 밉을 짓는다)
// - 환경맵(EnvironmentMap)과 한 자리에서 찍은 큐브(ReflectionProbeGroup)가 같이 쓴다.
// - 반사 프로브는 여럿을 2D 배열 텍스처 하나의 층에 모은다. 층마다 거른 큐브를 팔면체 판으로 편다. (drawOctahedral, 샘플러 하나로 프로브 둘을 섞는다, 유니티 URP 의 반사 프로브 아틀라스도 팔면체 판이다)
// - 거르기는 분할 합의 앞쪽(보는 쪽과 노멀과 반사 방향이 같다고 보고 GGX 로만 모은 빛)이다. 표본마다 확률 밀도에 맞는 밉을 읽어(걸러진 중요도 표본) 표본 128 개로 고르게 낸다.
//   칼리스 2013 "Real Shading in Unreal Engine 4", 크르지바네크와 콜베르트 2008 "Real-time Shading with Filtered Importance Sampling"
// - 그리는 함수는 beginPass 와 endPass 사이에서만 부른다. 앞의 GL 상태(프레임버퍼, 뷰포트, 프로그램, 정점 배열, 유닛 0 의 묶음, 깊이 시험, 섞기, 면 버리기, 가위, 색 쓰기)를 endPass 가 돌려놓는다.
//==============================================================================
/**
 * @private
 */
export class CubeMapFilter {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLFramebuffer } */ #framebuffer;
	/** @private @type { WebGLVertexArrayObject } */ #vertexArray;
	/** @private @type { Map<string, ShaderProgram> } */ #programTable; // 조각 셰이더 이름 → 프로그램. (처음 쓸 때 짓는다)
	/** @private @type { object | null } */ #savedState; // beginPass 가 적어 둔 상태.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#framebuffer = webGL2RenderingContext.createFramebuffer();
		this.#vertexArray = webGL2RenderingContext.createVertexArray();
		this.#programTable = new System.Map();
		this.#savedState = null;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		for (const shaderProgram of this.#programTable.values()) {
			shaderProgram.destroy();
		}
		this.#programTable.clear();
		this.#webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
		this.#webGL2RenderingContext.deleteVertexArray(this.#vertexArray);
	}

	//==============================================================================
	// 거른 큐브의 밉 수. (한 변이 8 이 될 때까지)
	//==============================================================================
	/**
	 * @param { number } size - 밉 0 의 한 변. (2 의 거듭제곱)
	 * @returns { number } 밉 수.
	 */
	static readFilteredLevelCount(size) {
		return System.Math.max(1, System.Math.round(System.Math.log2(size / FILTERED_MINIMUM_SIZE)) + 1);
	}

	//==============================================================================
	// 밉이 담는 거칠기. (셰이더 readEnvironmentReflection 이 거칠기로 밉을 고르는 셈의 거꾸로)
	// - 밉 자리는 거칠기 r 의 몫 b = (r - 0.045) / 0.955 에서 b x (1.7 - 0.7 b) x 끝 밉이다. (유니티 perceptualRoughnessToMipmapLevel 의 꼴, 매끈한 쪽에 밉을 더 준다)
	//==============================================================================
	/**
	 * @param { number } level - 밉.
	 * @param { number } levelCount - 밉 수.
	 * @returns { number } 거칠기. (0.045 ~ 1)
	 */
	static readLevelRoughness(level, levelCount) {
		const position = levelCount > 1 ? level / (levelCount - 1) : 0;
		const blend = (1.7 - System.Math.sqrt(System.Math.max(0, 2.89 - 2.8 * position))) / 1.4;
		return REFLECTION_MINIMUM_ROUGHNESS + (1 - REFLECTION_MINIMUM_ROUGHNESS) * blend;
	}

	//==============================================================================
	// 거르기 표본 짓기. (해머슬리 점의 GGX 반각 벡터로 비춘 방향, 확률 밀도에 맞는 원본 밉)
	//==============================================================================
	/**
	 * @param { number } roughness - 거칠기.
	 * @param { number } sourceSize - 원본 큐브의 밉 0 한 변.
	 * @returns { Float32Array } 표본마다 [x, y, z, 밉]. (노멀 아래로 비춘 것은 뺀다)
	 */
	static createFilterSamples(roughness, sourceSize) {
		const alpha = roughness * roughness;
		const alphaSquared = alpha * alpha;
		const texelSolidAngle = 4 * System.Math.PI / (6 * sourceSize * sourceSize);
		const sampleList = [];
		for (let index = 0; index < CUBE_MAP_FILTER_SAMPLE_COUNT; ++index) {
			const first = (index + 0.5) / CUBE_MAP_FILTER_SAMPLE_COUNT;
			// 반 데르 코르풋 수열. (비트를 뒤집은 소수)
			let second = 0;
			for (let bits = index, digit = 0.5; bits > 0; bits >>= 1, digit *= 0.5) {
				second += (bits & 1) * digit;
			}
			const cosineSquared = (1 - first) / (1 + (alphaSquared - 1) * first);
			const cosine = System.Math.sqrt(cosineSquared);
			const sine = System.Math.sqrt(System.Math.max(0, 1 - cosineSquared));
			const lightCosine = 2 * cosineSquared - 1;
			if (lightCosine <= 0) {
				continue;
			}
			const azimuth = 2 * System.Math.PI * second;
			const denominator = cosineSquared * (alphaSquared - 1) + 1;
			const density = alphaSquared / (System.Math.PI * denominator * denominator) / 4;
			const sampleSolidAngle = 1 / (CUBE_MAP_FILTER_SAMPLE_COUNT * density);
			const level = System.Math.max(0, 0.5 * System.Math.log2(sampleSolidAngle / texelSolidAngle) + FILTER_LEVEL_BIAS);
			sampleList.push(2 * cosine * sine * System.Math.cos(azimuth), 2 * cosine * sine * System.Math.sin(azimuth), lightCosine, level);
		}
		return new System.Float32Array(sampleList);
	}

	//==============================================================================
	// 빈 큐브 텍스처 짓기. (밉까지 자리를 잡고 쌍선형과 밉 사이 섞기, 가장자리 막기)
	//==============================================================================
	/**
	 * @param { number } size - 밉 0 의 한 변.
	 * @param { number } levelCount - 밉 수.
	 * @param { boolean } isFloat - RGBA16F 면 true, 아니면 SRGB8_ALPHA8. (실수 판에 그리지 못하는 기기)
	 * @returns { WebGLTexture } 큐브 텍스처.
	 */
	createCubeTexture(size, levelCount, isFloat) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, texture);
		for (let level = 0; level < levelCount; ++level) {
			for (let face = 0; face < 6; ++face) {
				webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face, level, isFloat ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.SRGB8_ALPHA8, size >> level, size >> level, 0, webGL2RenderingContext.RGBA, isFloat ? webGL2RenderingContext.HALF_FLOAT : webGL2RenderingContext.UNSIGNED_BYTE, null);
			}
		}
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_CUBE_MAP, webGL2RenderingContext.TEXTURE_MAX_LEVEL, levelCount - 1);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_CUBE_MAP, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR_MIPMAP_LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_CUBE_MAP, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_CUBE_MAP, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_CUBE_MAP, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		return texture;
	}

	//==============================================================================
	// 빈 팔면체 배열 텍스처 짓기. (층마다 거른 큐브 하나, 밉 하나 안은 쌍선형이고 밉 사이는 셰이더가 섞는다, 둘레의 한 텍셀 몫이 밉마다 다르다)
	//==============================================================================
	/**
	 * @param { number } size - 밉 0 의 한 변.
	 * @param { number } levelCount - 밉 수.
	 * @param { number } layerCount - 층 수.
	 * @param { boolean } isFloat - RGBA16F 면 true, 아니면 SRGB8_ALPHA8.
	 * @returns { WebGLTexture } 배열 텍스처.
	 */
	createOctahedralTexture(size, levelCount, layerCount, isFloat) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const target = webGL2RenderingContext.TEXTURE_2D_ARRAY;
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D_ARRAY);
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(target, texture);
		webGL2RenderingContext.texStorage3D(target, levelCount, isFloat ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.SRGB8_ALPHA8, size, size, layerCount);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR_MIPMAP_NEAREST);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.bindTexture(target, previousTexture);
		return texture;
	}

	//==============================================================================
	// 그리기 묶음 시작. (앞의 GL 상태를 적고 큐브 면을 그릴 상태로 바꾼다)
	//==============================================================================
	beginPass() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const readUnitBinding = (name) => {
			const activeTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
			const texture = webGL2RenderingContext.getParameter(name);
			webGL2RenderingContext.activeTexture(activeTexture);
			return texture;
		};
		this.#savedState = {
			framebuffer: webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING),
			viewport: webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT),
			program: webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM),
			vertexArray: webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING),
			activeTexture: webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE),
			texture: readUnitBinding(webGL2RenderingContext.TEXTURE_BINDING_2D),
			cubeTexture: readUnitBinding(webGL2RenderingContext.TEXTURE_BINDING_CUBE_MAP),
			colorMask: webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK),
			enabledCapabilityList: [webGL2RenderingContext.DEPTH_TEST, webGL2RenderingContext.BLEND, webGL2RenderingContext.CULL_FACE, webGL2RenderingContext.SCISSOR_TEST].filter((capability) => webGL2RenderingContext.isEnabled(capability)),
		};
		for (const capability of this.#savedState.enabledCapabilityList) {
			webGL2RenderingContext.disable(capability);
		}
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
		webGL2RenderingContext.bindVertexArray(this.#vertexArray);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 그리기 묶음 끝. (적어 둔 상태로 돌린다)
	//==============================================================================
	endPass() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const savedState = this.#savedState;
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X, null, 0);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, savedState.framebuffer);
		webGL2RenderingContext.viewport(savedState.viewport[0], savedState.viewport[1], savedState.viewport[2], savedState.viewport[3]);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, savedState.cubeTexture);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, savedState.texture);
		webGL2RenderingContext.activeTexture(savedState.activeTexture);
		webGL2RenderingContext.useProgram(savedState.program);
		webGL2RenderingContext.bindVertexArray(savedState.vertexArray);
		webGL2RenderingContext.colorMask(savedState.colorMask[0], savedState.colorMask[1], savedState.colorMask[2], savedState.colorMask[3]);
		for (const capability of savedState.enabledCapabilityList) {
			webGL2RenderingContext.enable(capability);
		}
		this.#savedState = null;
	}

	//==============================================================================
	// 프로그램 꺼내 쓰기. (처음 부를 때 짓는다, 원본 텍스처는 유닛 0)
	//==============================================================================
	/**
	 * @param { string } name - 프로그램 이름.
	 * @param { string } fragmentShaderSource - 조각 셰이더.
	 * @returns { ShaderProgram } 쓰는 프로그램.
	 */
	#useProgram(name, fragmentShaderSource) {
		let shaderProgram = this.#programTable.get(name);
		if (shaderProgram === undefined) {
			shaderProgram = new ShaderProgram(this.#webGL2RenderingContext, FACE_VERTEXSHADER_SOURCE, fragmentShaderSource);
			this.#programTable.set(name, shaderProgram);
		}
		shaderProgram.useProgram();
		return shaderProgram;
	}

	//==============================================================================
	// 큐브의 면 하나 그리기. (프로그램과 유니폼을 정한 뒤)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 쓰는 프로그램.
	 * @param { object } target - { texture, size, level, face } 그릴 곳. (size 는 밉 0 의 한 변)
	 */
	#drawFace(shaderProgram, target) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const size = System.Math.max(1, target.size >> target.level);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + target.face, target.texture, target.level);
		webGL2RenderingContext.viewport(0, 0, size, size);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("face"), target.face);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
	}

	//==============================================================================
	// 정거 원통 그림을 면 하나에 그리기.
	//==============================================================================
	/**
	 * @param { WebGLTexture } sourceTexture - 정거 원통 그림. (선형으로 읽히는 2D 텍스처)
	 * @param { number } sourceLevel - 읽을 밉.
	 * @param { object } target - { texture, size, level, face }.
	 */
	drawEquirectangular(sourceTexture, sourceLevel, target) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shaderProgram = this.#useProgram("equirectangular", EQUIRECTANGULAR_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sourceTexture);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("sourceLevel"), sourceLevel);
		this.#drawFace(shaderProgram, target);
	}

	//==============================================================================
	// 큐브를 면 하나에 옮겨 그리기.
	//==============================================================================
	/**
	 * @param { WebGLTexture } sourceTexture - 원본 큐브.
	 * @param { number } sourceLevel - 읽을 밉.
	 * @param { boolean } isDepthFlipped - 원본의 z 를 뒤집어 읽을지. (안에서 본 여섯 장으로 지은 큐브, 앞 장이 -z 를 본다)
	 * @param { object } target - { texture, size, level, face }.
	 */
	drawCube(sourceTexture, sourceLevel, isDepthFlipped, target) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shaderProgram = this.#useProgram("cube", CUBE_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, sourceTexture);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("sourceLevel"), sourceLevel);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("sourceDepthScale"), isDepthFlipped ? -1 : 1);
		this.#drawFace(shaderProgram, target);
	}

	//==============================================================================
	// 절차 하늘을 면 하나에 그리기. (해 원반은 뺀다)
	//==============================================================================
	/**
	 * @param { Float32Array } skyValues - ProceduralSky.readUniformValues 의 값.
	 * @param { object } target - { texture, size, level, face }.
	 */
	drawSky(skyValues, target) {
		const shaderProgram = this.#useProgram("sky", SKY_FRAGMENTSHADER_SOURCE);
		this.#webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("proceduralSky"), skyValues);
		this.#drawFace(shaderProgram, target);
	}

	//==============================================================================
	// GGX 로 거른 면 하나 그리기.
	//==============================================================================
	/**
	 * @param { WebGLTexture } sourceTexture - 거를 큐브. (밉이 끝까지 있는 것)
	 * @param { Float32Array } filterSamples - createFilterSamples 의 값.
	 * @param { object } target - { texture, size, level, face }.
	 */
	drawFiltered(sourceTexture, filterSamples, target) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shaderProgram = this.#useProgram("filter", FILTER_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, sourceTexture);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("filterSamples"), filterSamples);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("filterSampleCount"), filterSamples.length / 4);
		this.#drawFace(shaderProgram, target);
	}

	//==============================================================================
	// 거른 큐브를 팔면체 층에 그리기. (밉 하나에 한 번)
	//==============================================================================
	/**
	 * @param { WebGLTexture } sourceTexture - 거를 큐브. (밉이 끝까지 있는 것)
	 * @param { Float32Array | null } filterSamples - createFilterSamples 의 값. (null 이면 거르지 않고 옮긴다)
	 * @param { object } target - { texture, size, level, layer } 그릴 곳. (createOctahedralTexture 의 텍스처, size 는 밉 0 의 한 변)
	 */
	drawOctahedral(sourceTexture, filterSamples, target) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shaderProgram = filterSamples === null ? this.#useProgram("octahedralCopy", OCTAHEDRAL_COPY_FRAGMENTSHADER_SOURCE) : this.#useProgram("octahedralFilter", OCTAHEDRAL_FILTER_FRAGMENTSHADER_SOURCE);
		const size = System.Math.max(1, target.size >> target.level);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, sourceTexture);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("octahedralSize"), size);
		if (filterSamples !== null) {
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("filterSamples"), filterSamples);
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("filterSampleCount"), filterSamples.length / 4);
		}
		webGL2RenderingContext.framebufferTextureLayer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, target.texture, target.level, target.layer);
		webGL2RenderingContext.viewport(0, 0, size, size);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
	}

	//==============================================================================
	// 큐브의 여섯 면 읽기. (GPU 를 기다린다, 환경광 투영에 쓰는 작은 큐브만)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture - 큐브.
	 * @param { number } size - 읽을 밉의 한 변.
	 * @param { number } level - 밉.
	 * @param { boolean } isFloat - RGBA16F 면 true, SRGB8_ALPHA8 이면 false. (sRGB 를 풀어 돌려준다)
	 * @returns { Array<Float32Array> } 면마다 선형 RGBA.
	 */
	readFaces(texture, size, level, isFloat) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const faceDataList = [];
		for (let face = 0; face < 6; ++face) {
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face, texture, level);
			const data = new System.Float32Array(size * size * 4);
			if (isFloat) {
				webGL2RenderingContext.readPixels(0, 0, size, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, data);
			}
			else {
				const bytes = new System.Uint8Array(size * size * 4);
				webGL2RenderingContext.readPixels(0, 0, size, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bytes);
				for (let index = 0; index < bytes.length; ++index) {
					const value = bytes[index] / 255;
					data[index] = value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4);
				}
			}
			faceDataList.push(data);
		}
		return faceDataList;
	}
}
