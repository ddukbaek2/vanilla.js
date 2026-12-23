//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { addColorSpaceDefine } from "../core/graphic/colorspace.js";
import { ShaderProgram } from "../core/graphic/shaderprogram.js";
import { EQUIRECTANGULAR_GLSL } from "./cubemapfilter.js";
import { ENVIRONMENT_REFLECTION_TEXTURE_UNIT } from "./environmentlight.js";
import { EnvironmentSource } from "./environmentmap.js";
import { PROCEDURAL_SKY_GLSL } from "./proceduralsky.js";
import { FRAME_BLOCK_BINDING } from "./renderer3d.js";
import { COLOR_SPACE_CHUNK, FRAME_BLOCK_CHUNK } from "./toon/toonrenderer.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 배경의 정점 셰이더. (화면을 덮는 삼각형, 깊이는 가장 먼 값 1, 어트리뷰트 없음)
// - 보는 방향은 보기 투영 행렬의 줄 셋에서 바로 낸다. 화면 자리 (x, y) 의 광선 d 는 (첫 줄 - x 넷째 줄) . d = 0, (둘째 줄 - y 넷째 줄) . d = 0 이라 두 줄의 외적이다.
//   평행 이동이 들지 않아 카메라가 원점에서 멀어도 떨리지 않고(카메라 상대 렌더링과 같은 화면), 가까운 거리와 먼 거리에도 상관없다. 직교 카메라는 모든 화소가 카메라 방향이다.
const SKY_VERTEX_BODY = `out vec3 skyDirection;
void main() {
	vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
	vec3 rowX = vec3(viewProjectionMatrix[0][0], viewProjectionMatrix[1][0], viewProjectionMatrix[2][0]);
	vec3 rowY = vec3(viewProjectionMatrix[0][1], viewProjectionMatrix[1][1], viewProjectionMatrix[2][1]);
	vec3 rowW = vec3(viewProjectionMatrix[0][3], viewProjectionMatrix[1][3], viewProjectionMatrix[2][3]);
	vec3 direction = cross(rowX - position.x * rowW, rowY - position.y * rowW);
	skyDirection = dot(direction, cameraForward) < 0.0 ? -direction : direction;
	gl_Position = vec4(position, 1.0, 1.0);
}
`;

// 배경의 조각 셰이더. (원본 꼴마다 정의 하나, skySettings 는 x 돌림의 cos, y 돌림의 sin, z 노출, w 읽을 밉)
const SKY_FRAGMENT_BODY = `in vec3 skyDirection;
out vec4 fragmentColor;
uniform vec4 skySettings;
#if defined(SKY_EQUIRECTANGULAR)
uniform highp sampler2D skyTexture;
${EQUIRECTANGULAR_GLSL}vec3 readSky(vec3 direction) {
	return textureLod(skyTexture, readEquirectangularUv(direction), 0.0).rgb;
}
#elif defined(SKY_CUBE)
uniform highp samplerCube skyTexture;
vec3 readSky(vec3 direction) {
	return textureLod(skyTexture, vec3(direction.xy, -direction.z), 0.0).rgb;
}
#elif defined(SKY_FILTERED)
uniform highp samplerCube skyTexture;
vec3 readSky(vec3 direction) {
	return textureLod(skyTexture, direction, skySettings.w).rgb;
}
#else
${PROCEDURAL_SKY_GLSL}vec3 readSky(vec3 direction) {
	return readProceduralSky(direction, 1.0);
}
#endif
void main() {
	vec3 direction = normalize(skyDirection);
	direction = vec3(direction.x * skySettings.x - direction.z * skySettings.y, direction.y, direction.x * skySettings.y + direction.z * skySettings.x);
	fragmentColor = vec4(toOutput(readSky(direction) * skySettings.z), 1.0);
}
`;

// 원본 꼴 → 정의.
const SKY_DEFINE_TABLE = {
	equirectangular: "#define SKY_EQUIRECTANGULAR\n",
	cube: "#define SKY_CUBE\n",
	filtered: "#define SKY_FILTERED\n",
	sky: "",
};

// 배경의 2D 텍스처 유닛. (정거 원통 그림, 바탕색 텍스처와 같은 유닛이라 다음 그리기가 다시 묶는다)
const SKY_TEXTURE_UNIT = 4;


//==============================================================================
// 배경 하늘 그리기. (장면 빛의 환경맵을 화면 뒤에 깐다, ToonRenderer.drawSky 가 쓴다)
// - 깊이는 가장 먼 값(1)이고 쓰지 않는다. 그래서 불투명한 것을 다 그린 뒤에 그리면 빈 화소만 칠한다. (유니티 스카이박스와 같은 자리)
// - 색은 그 렌더러의 내보내기를 따른다. HDR 출력이면 선형 값 그대로(후처리가 톤 매핑), 아니면 화면 색으로 바꾼다. 해 원반의 밝기는 1 을 넘으므로 블룸이 걸린다.
// - 안개는 걸지 않는다. (안개 색을 지평선 색에 맞추려면 ProceduralSky.readRadiance)
//==============================================================================
/**
 * @private
 */
export class SkyRenderer {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { string } */ #colorSpace;
	/** @private @type { WebGLVertexArrayObject } */ #vertexArray;
	/** @private @type { Map<string, ShaderProgram> } */ #programTable; // 원본 꼴 → 프로그램. (처음 그릴 때 짓는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { string } colorSpace - 색 공간. (ColorSpace)
	 */
	constructor(webGL2RenderingContext, colorSpace) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#colorSpace = colorSpace;
		this.#vertexArray = webGL2RenderingContext.createVertexArray();
		this.#programTable = new System.Map();
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		for (const shaderProgram of this.#programTable.values()) {
			shaderProgram.destroy();
		}
		this.#programTable.clear();
		this.#webGL2RenderingContext.deleteVertexArray(this.#vertexArray);
	}

	//==============================================================================
	// 배경 셰이더의 소스. (원본 꼴 하나)
	//==============================================================================
	/**
	 * @param { string } sourceKind - equirectangular, cube, filtered, sky.
	 * @param { string } colorSpace - 색 공간. (ColorSpace)
	 * @returns { object } { vertexShader, fragmentShader }.
	 */
	static readProgramSources(sourceKind, colorSpace) {
		const head = "#version 300 es\n" + SKY_DEFINE_TABLE[sourceKind] + "precision highp float;\n" + FRAME_BLOCK_CHUNK;
		return { vertexShader: addColorSpaceDefine(head + SKY_VERTEX_BODY, colorSpace), fragmentShader: addColorSpaceDefine(head + COLOR_SPACE_CHUNK + SKY_FRAGMENT_BODY, colorSpace) };
	}

	//==============================================================================
	// 그리기. (프레임 블록을 묶은 뒤, 깊이 시험 LEQUAL 인 프레임의 그리기 상태에서)
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 환경맵을 받은 장면 빛.
	 */
	draw(lightEnvironment) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const environmentMap = lightEnvironment.getEnvironmentMap();
		const skyBlur = lightEnvironment.getSkyBlur();
		const isFiltered = skyBlur > 0 && environmentMap.getReflectionTexture() !== null;
		const sourceKind = isFiltered ? "filtered" : environmentMap.getSourceKind();
		let shaderProgram = this.#programTable.get(sourceKind);
		if (shaderProgram === undefined) {
			const sources = SkyRenderer.readProgramSources(sourceKind, this.#colorSpace);
			shaderProgram = new ShaderProgram(webGL2RenderingContext, sources.vertexShader, sources.fragmentShader);
			webGL2RenderingContext.uniformBlockBinding(shaderProgram.getProgram(), webGL2RenderingContext.getUniformBlockIndex(shaderProgram.getProgram(), "ToonFrame"), FRAME_BLOCK_BINDING);
			this.#programTable.set(sourceKind, shaderProgram);
		}
		shaderProgram.useProgram();
		const rotation = lightEnvironment.getEnvironmentRotation();
		const level = isFiltered ? skyBlur * (1.7 - 0.7 * skyBlur) * (environmentMap.getReflectionLevelCount() - 1) : 0;
		webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("skySettings"), System.Math.cos(rotation), System.Math.sin(rotation), lightEnvironment.getEnvironmentExposure(), level);
		if (sourceKind === EnvironmentSource.sky) {
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("proceduralSky"), environmentMap.getSky().readUniformValues());
		}
		else {
			const isPlane = sourceKind === EnvironmentSource.equirectangular;
			const unit = isPlane ? SKY_TEXTURE_UNIT : ENVIRONMENT_REFLECTION_TEXTURE_UNIT;
			const activeTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(isPlane ? webGL2RenderingContext.TEXTURE_2D : webGL2RenderingContext.TEXTURE_CUBE_MAP, isFiltered ? environmentMap.getReflectionTexture() : environmentMap.getSourceTexture());
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("skyTexture"), unit);
			webGL2RenderingContext.activeTexture(activeTexture);
		}
		webGL2RenderingContext.bindVertexArray(this.#vertexArray);
		const isCullFaceEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.depthMask(false);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
		webGL2RenderingContext.depthMask(true);
		if (isCullFaceEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		}
	}
}
