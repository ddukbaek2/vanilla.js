//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 큐브맵 면마다 카메라가 보는 쪽과 위쪽. (+x, -x, +y, -y, +z, -z, OpenGL 큐브맵의 면과 s, t 그대로라 뒤집지 않고 바로 면에 그린다)
const FACE_VIEW_LIST = System.Object.freeze([
	{ forward: [1, 0, 0], up: [0, -1, 0] },
	{ forward: [-1, 0, 0], up: [0, -1, 0] },
	{ forward: [0, 1, 0], up: [0, 0, 1] },
	{ forward: [0, -1, 0], up: [0, 0, -1] },
	{ forward: [0, 0, 1], up: [0, -1, 0] },
	{ forward: [0, 0, -1], up: [0, -1, 0] },
]);

// 깊이 비트 24 의 정규화 깊이를 비우는 값.
const FAR_DEPTH = 1;


//==============================================================================
// 프로브가 장면을 찍는 보기 하나. (ReflectionProbeGroup.update 와 LightProbeGroup.update 가 그리기 콜백에 넘긴다)
// - 콜백은 렌더러가 이미 이 보기로 프레임을 연 채 불린다. 콜백 안에서는 beginFrame 과 endFrame 을 부르지 않고 그리기만 한다. (drawMesh, DrawQueue3D.draw, 배경 하늘은 그리기 줄이 저절로 그리고 바로 그릴 때는 drawSky)
//   ToonRenderer 가 아닌 렌더러(SkinnedModelRenderer)로 그릴 것이 있으면 여기 담긴 행렬과 자리를 넘긴다.
// - 프로브에 담을 것(움직이지 않는 배경)만 그리는 것이 보통이다. 프로브 자리에 있는 물체와 움직이는 물체는 그리지 않는다.
// - isBackface 가 참인 보기는 막힌 라이트 프로브를 가리는 패스다. (뒷면만 그린다) 콜백은 같은 것을 그대로 그리면 된다. 색은 쓰지 않으므로 하늘과 효과는 빼도 된다.
//==============================================================================
/**
 * @example <caption>찍는 면마다 방의 모형만 그리기</caption>
 * import { ToonRenderer, ReflectionProbeGroup, MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createTranslation(0, 0, -3), "#c04040", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * const probeGroup = new ReflectionProbeGroup(webGL2RenderingContext, { resolution: 16 });
 * probeGroup.addProbe({ position: [0, 0, 0], minimum: [-4, -4, -4], maximum: [4, 4, 4] });
 * const faceList = [];
 * probeGroup.update(renderer, (captureRenderer, view) => {
 * 	faceList.push(view.face);
 * 	captureRenderer.drawMesh(mesh, Matrix4.createIdentity());
 * });
 * if (faceList.join(",") !== "0,1,2,3,4,5") {
 * 	throw new Error("unexpected faces " + faceList);
 * }
 */
export class ProbeCaptureView extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ face; // 큐브맵의 면. (+x, -x, +y, -y, +z, -z)
	/** @type { Array<number> } */ position; // 찍는 자리. ([x, y, z] 월드)
	/** @type { number } */ size; // 면 한 변. (픽셀)
	/** @type { boolean } */ isBackface; // 막힌 프로브를 가리려고 뒷면만 그리는 패스인지.
	/** @type { Matrix4 } */ viewMatrix; // 월드 → 카메라.
	/** @type { Matrix4 } */ projectionMatrix; // 90 도 정사각형 원근.
	/** @type { Matrix4 } */ viewProjectionMatrix; // 투영 x 보기.

	//==============================================================================
	// 생성. (프로브 무리가 면마다 짓는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Array<number> } position - 찍는 자리. [x, y, z]
	 * @param { number } face - 큐브맵의 면. (0 ~ 5)
	 * @param { number } size - 면 한 변. (픽셀)
	 * @param { number } nearDistance - 가까운 평면.
	 * @param { number } farDistance - 먼 평면.
	 * @param { boolean } isBackface - 뒷면만 그리는 패스인지.
	 */
	constructor(position, face, size, nearDistance, farDistance, isBackface) {
		super();

		const { forward, up } = FACE_VIEW_LIST[face];
		this.face = face;
		this.position = [position[0], position[1], position[2]];
		this.size = size;
		this.isBackface = isBackface;
		this.viewMatrix = Matrix4.createLookAt(Vector3.create(position[0], position[1], position[2]), Vector3.create(position[0] + forward[0], position[1] + forward[1], position[2] + forward[2]), Vector3.create(up[0], up[1], up[2]));
		this.projectionMatrix = Matrix4.createPerspective(System.Math.PI / 2, 1, nearDistance, farDistance);
		this.viewProjectionMatrix = this.projectionMatrix.clone();
		this.viewProjectionMatrix.multiply(this.viewMatrix);
	}

	//==============================================================================
	// 자리를 원점으로 옮긴 보기와 투영. (카메라 상대 렌더링, 월드 자리에서 찍는 자리를 뺀 점을 받는다)
	//==============================================================================
	/**
	 * @returns { Matrix4 } 투영 x 돌림만 남긴 보기.
	 * @private
	 */
	createRelativeViewProjectionMatrix() {
		const { forward, up } = FACE_VIEW_LIST[this.face];
		const matrix = this.projectionMatrix.clone();
		matrix.multiply(Matrix4.createLookAt(Vector3.create(0, 0, 0), Vector3.create(forward[0], forward[1], forward[2]), Vector3.create(up[0], up[1], up[2])));
		return matrix;
	}
}


//==============================================================================
// 프로브가 장면을 찍는 판. (색과 깊이, 큐브 하나이거나 여섯 면을 가로로 늘어놓은 2D 판 하나)
// - 큐브(isCube)는 GPU 가 거르고(반사 프로브), 2D 판은 여섯 면을 한 번에 읽어 CPU 가 투영한다(라이트 프로브).
// - 색은 선형 HDR 이다. (RGBA16F, 실수 판에 그리지 못하는 기기는 SRGB8_ALPHA8 이고 1 에서 잘린다)
// - 그리는 함수는 beginPass 와 endPass 사이에서만 부른다. 앞의 GL 상태(프레임버퍼, 뷰포트, 비우는 값, 쓰기 마스크, 가위)를 endPass 가 돌려놓는다.
//==============================================================================
/**
 * @private
 */
export class ProbeCaptureTarget {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { number } */ #size;
	/** @private @type { boolean } */ #isCube;
	/** @private @type { boolean } */ #isFloat;
	/** @private @type { WebGLTexture } */ #texture;
	/** @private @type { WebGLRenderbuffer } */ #depthRenderbuffer;
	/** @private @type { WebGLFramebuffer } */ #framebuffer;
	/** @private @type { object | null } */ #savedState;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { number } size - 면 한 변. (큐브면 2 의 거듭제곱)
	 * @param { boolean } isCube - 큐브면 true, 여섯 면을 늘어놓은 2D 판이면 false.
	 * @param { boolean } isFloat - RGBA16F 면 true, 아니면 SRGB8_ALPHA8.
	 */
	constructor(webGL2RenderingContext, size, isCube, isFloat) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#size = size;
		this.#isCube = isCube;
		this.#isFloat = isFloat;
		this.#savedState = null;
		const target = isCube ? webGL2RenderingContext.TEXTURE_CUBE_MAP : webGL2RenderingContext.TEXTURE_2D;
		const width = isCube ? size : size * 6;
		const previousTexture = webGL2RenderingContext.getParameter(isCube ? webGL2RenderingContext.TEXTURE_BINDING_CUBE_MAP : webGL2RenderingContext.TEXTURE_BINDING_2D);
		const previousRenderbuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.RENDERBUFFER_BINDING);
		this.#texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(target, this.#texture);
		const levelCount = isCube ? System.Math.floor(System.Math.log2(size)) + 1 : 1;
		for (let level = 0; level < levelCount; ++level) {
			for (let face = 0; face < (isCube ? 6 : 1); ++face) {
				webGL2RenderingContext.texImage2D(isCube ? webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face : target, level, isFloat ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.SRGB8_ALPHA8, width >> level, size >> level, 0, webGL2RenderingContext.RGBA, isFloat ? webGL2RenderingContext.HALF_FLOAT : webGL2RenderingContext.UNSIGNED_BYTE, null);
			}
		}
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAX_LEVEL, levelCount - 1);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, isCube ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, isCube ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.bindTexture(target, previousTexture);
		this.#depthRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, this.#depthRenderbuffer);
		webGL2RenderingContext.renderbufferStorage(webGL2RenderingContext.RENDERBUFFER, webGL2RenderingContext.DEPTH_COMPONENT24, width, size);
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, previousRenderbuffer);
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		this.#framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, isCube ? webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X : webGL2RenderingContext.TEXTURE_2D, this.#texture, 0);
		webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.DEPTH_ATTACHMENT, webGL2RenderingContext.RENDERBUFFER, this.#depthRenderbuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		this.#webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
		this.#webGL2RenderingContext.deleteRenderbuffer(this.#depthRenderbuffer);
		this.#webGL2RenderingContext.deleteTexture(this.#texture);
	}

	//==============================================================================
	// 색 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 큐브나 2D 판.
	 */
	getTexture() {
		return this.#texture;
	}

	//==============================================================================
	// 면 한 변 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 변. (픽셀)
	 */
	getSize() {
		return this.#size;
	}

	//==============================================================================
	// 찍기 묶음 시작. (앞의 GL 상태를 적는다)
	//==============================================================================
	beginPass() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		this.#savedState = {
			framebuffer: webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING),
			viewport: webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT),
			clearColor: webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_CLEAR_VALUE),
			clearDepth: webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_CLEAR_VALUE),
			colorMask: webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK),
			depthMask: webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK),
			scissorBox: webGL2RenderingContext.getParameter(webGL2RenderingContext.SCISSOR_BOX),
			isScissorEnabled: webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST),
		};
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
	}

	//==============================================================================
	// 찍기 묶음 끝. (적어 둔 상태로 돌린다)
	//==============================================================================
	endPass() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const savedState = this.#savedState;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, savedState.framebuffer);
		webGL2RenderingContext.viewport(savedState.viewport[0], savedState.viewport[1], savedState.viewport[2], savedState.viewport[3]);
		webGL2RenderingContext.clearColor(savedState.clearColor[0], savedState.clearColor[1], savedState.clearColor[2], savedState.clearColor[3]);
		webGL2RenderingContext.clearDepth(savedState.clearDepth);
		webGL2RenderingContext.colorMask(savedState.colorMask[0], savedState.colorMask[1], savedState.colorMask[2], savedState.colorMask[3]);
		webGL2RenderingContext.depthMask(savedState.depthMask);
		webGL2RenderingContext.scissor(savedState.scissorBox[0], savedState.scissorBox[1], savedState.scissorBox[2], savedState.scissorBox[3]);
		if (savedState.isScissorEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
		else {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		this.#savedState = null;
	}

	//==============================================================================
	// 면 하나 찍기. (비우고, 렌더러의 프레임을 그 면의 보기로 열어 그리기 콜백을 부른다)
	// - 뒷면 패스는 앞서 찍은 앞면의 깊이를 남기고 색만 0 으로 비운다. 그래서 앞면보다 가까운 뒷면이 있는 화소만 알파가 1 이 된다.
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 그릴 렌더러. (프레임 밖)
	 * @param { ProbeCaptureView } view - 찍는 보기.
	 * @param { Function } drawScene - (renderer, view) 그리기 콜백.
	 */
	drawFace(renderer, view, drawScene) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const size = this.#size;
		const left = this.#isCube ? 0 : view.face * size;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
		if (this.#isCube) {
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + view.face, this.#texture, 0);
		}
		webGL2RenderingContext.viewport(left, 0, size, size);
		webGL2RenderingContext.scissor(left, 0, size, size);
		webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.depthMask(true);
		webGL2RenderingContext.clearColor(0, 0, 0, view.isBackface ? 0 : 1);
		webGL2RenderingContext.clearDepth(FAR_DEPTH);
		webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | (view.isBackface ? 0 : webGL2RenderingContext.DEPTH_BUFFER_BIT));
		renderer.beginCaptureFrame(view);
		try {
			drawScene(renderer, view);
		}
		finally {
			renderer.endCaptureFrame();
		}
	}

	//==============================================================================
	// 큐브의 밉 짓기. (거르기가 읽는다)
	//==============================================================================
	generateMipmap() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_CUBE_MAP);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, this.#texture);
		webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_CUBE_MAP);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, previousTexture);
	}

	//==============================================================================
	// 여섯 면의 화소를 큐브에 올리기. (구운 자료, 면 차례와 줄 차례는 OpenGL 큐브맵 그대로)
	//==============================================================================
	/**
	 * @param { Array<Float32Array> } faceDataList - 면마다 선형 RGBA. (한 변이 이 판과 같다)
	 */
	uploadFaces(faceDataList) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const size = this.#size;
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_CUBE_MAP);
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, this.#texture);
		faceDataList.forEach((faceData, face) => {
			if (this.#isFloat) {
				webGL2RenderingContext.texSubImage2D(webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, 0, 0, size, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, faceData);
				return;
			}
			const bytes = new System.Uint8Array(faceData.length);
			for (let index = 0; index < bytes.length; ++index) {
				const value = System.Math.max(0, System.Math.min(1, faceData[index]));
				bytes[index] = System.Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * System.Math.pow(value, 1 / 2.4) - 0.055));
			}
			webGL2RenderingContext.texSubImage2D(webGL2RenderingContext.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, 0, 0, size, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bytes);
		});
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_CUBE_MAP, previousTexture);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
	}

	//==============================================================================
	// 여섯 면을 늘어놓은 2D 판 읽기. (GPU 를 기다린다, beginPass 안에서)
	//==============================================================================
	/**
	 * @returns { Array<Float32Array> } 면마다 선형 RGBA.
	 */
	readFaces() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const size = this.#size;
		const width = size * 6;
		const pixels = new System.Float32Array(width * size * 4);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
		if (this.#isFloat) {
			webGL2RenderingContext.readPixels(0, 0, width, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, pixels);
		}
		else {
			const bytes = new System.Uint8Array(pixels.length);
			webGL2RenderingContext.readPixels(0, 0, width, size, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bytes);
			for (let index = 0; index < bytes.length; ++index) {
				const value = bytes[index] / 255;
				pixels[index] = index % 4 === 3 ? value : (value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4));
			}
		}
		const faceDataList = [];
		for (let face = 0; face < 6; ++face) {
			const faceData = new System.Float32Array(size * size * 4);
			for (let row = 0; row < size; ++row) {
				const offset = (row * width + face * size) * 4;
				faceData.set(pixels.subarray(offset, offset + size * 4), row * size * 4);
			}
			faceDataList.push(faceData);
		}
		return faceDataList;
	}
}
