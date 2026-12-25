//==============================================================================
// 포함 모듈 목록.
//==============================================================================
import { Object } from "../../base/object.js";
import { CompressedImage } from "./compressedimage.js";
import { DecodedImageStore } from "./decodedimagestore.js";
import { RenderTargetImage } from "./rendertargetimage.js";


//==============================================================================
// 상수 목록.
//==============================================================================
// 알파를 곱하지 않은 그림을 곱해 옮기는 셰이더. (정점 버퍼 없이 화면을 덮는 세모 하나, 화소마다 c * a 를 8 비트로 반올림한다)
// - 8 비트 c, a 의 c * a / 255 는 늘 정수와 0.5 사이에서 1 / 510 넘게 떨어져 있어, 실수 곱의 오차로 반올림이 바뀌지 않는다. (정확한 반올림과 같다)
const PREMULTIPLY_VERTEX_SHADER_SOURCE = `#version 300 es
void main() {
	vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`;
const PREMULTIPLY_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
uniform highp sampler2D sourceImage;
out vec4 fragmentColor;
void main() {
	vec4 color = texelFetch(sourceImage, ivec2(gl_FragCoord.xy), 0);
	// 8 비트 정수로 되돌려 곱하고 직접 반올림한다. (판에 쓸 때의 반올림은 GPU 마다 경계 가까이에서 한 단계 갈린다)
	vec4 bytes = floor(color * 255.0 + 0.5);
	fragmentColor = vec4(floor(bytes.rgb * bytes.a / 255.0 + 0.5), bytes.a) / 255.0;
}
`;
// 알파를 곱해 옮기는 동안 끄는 GL 기능. (끝나면 앞 상태로 되돌린다)
const PREMULTIPLY_DISABLED_CAPABILITY_NAME_LIST = ["BLEND", "SCISSOR_TEST", "DEPTH_TEST", "STENCIL_TEST", "CULL_FACE", "DITHER", "RASTERIZER_DISCARD", "SAMPLE_ALPHA_TO_COVERAGE", "SAMPLE_COVERAGE", "POLYGON_OFFSET_FILL"];


//==============================================================================
// 이미지 텍스처 캐시.
// - HTMLImageElement / HTMLCanvasElement / OffscreenCanvas 를 WebGLTexture 로
//   업로드하고 WeakMap 으로 캐시한다. (원본이 수거되면 엔트리도 함께 수거)
// - ImageAsset 이 미리 풀어 둔 ImageBitmap 이 있으면 그것을 올리고 닫는다. (DecodedImageStore, 그림 요소를 다시 풀지 않는다)
//   미리 푼 그림은 미리 곱한 알파, sRGB, 뒤집지 않음으로 지어 그림 요소를 올린 결과와 화소까지 같다.
//   알파를 곱하지 않고 푼 그림(알파 WebP)은 곧게 올린 뒤 GPU 로 정확히 반올림해 곱해 옮긴다. (WebGL 은 ImageBitmap 에 UNPACK_PREMULTIPLY_ALPHA_WEBGL 을 걸지 않는다)
// - 렌더 타깃 그림(RenderTargetImage)은 올리지 않고 타깃의 지금 텍스처를 그대로 준다. (아래 줄이 0 행이라 그리는 쪽이 V 를 뒤집는다, 밉맵은 쓰지 않는다)
// - 압축 그림(CompressedImage)은 압축 꼴 그대로 파일에 든 밉맵 단계까지 올린다. (밉맵을 짓지 않는다) 기기가 받지 않으면 한 번 알리고 null 이다.
//==============================================================================
export class ImageTextureCache extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WeakMap<object, { texture: WebGLTexture | null, isSmoothingApplied: boolean, isMipmapApplied: boolean, hasMipmap: boolean, isCompressed: boolean }> } */ #entries;
	/** @private @type { ((texture: WebGLTexture) => void) | null } */ #textureBinder; // 텍스처를 묶는 함수. (주인 Graphic 이 묶은 텍스처를 기억하게 넘긴다, null 이면 바로 묶는다)
	/** @private @type { WebGLProgram | null | undefined } */ #premultiplyProgram; // 알파를 곱해 옮기는 프로그램. (처음 쓸 때 짓는다, 짓지 못했으면 null)
	/** @private @type { WebGLVertexArrayObject | null } */ #emptyVertexArray; // 정점 속성 없는 버텍스 어레이. (곱해 옮길 때 묶는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext
	 * @param { ((texture: WebGLTexture) => void) | null } textureBinder - 텍스처를 묶는 함수. (null 이면 바로 묶는다)
	 */
	constructor(webGL2RenderingContext, textureBinder = null) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#entries = new WeakMap();
		this.#textureBinder = textureBinder;
		this.#premultiplyProgram = undefined;
		this.#emptyVertexArray = null;
	}

	//==============================================================================
	// 이미지에 대응하는 텍스처 반환. (없으면 업로드 후 반환)
	// - 아직 로드되지 않은 이미지(크기 0)는 null 을 반환한다.
	// - 밉맵은 스무딩이 켜졌을 때만 쓴다. 처음 필요할 때 한 번 만든다.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage | CompressedImage } image
	 * @param { boolean } isSmoothingEnabled
	 * @param { boolean } isMipmapEnabled 줄여 그릴 때 밉맵을 쓸지. (기본 false)
	 * @returns { WebGLTexture | null }
	 */
	getTexture(image, isSmoothingEnabled, isMipmapEnabled = false) {
		if (image === null || image === undefined) {
			return null;
		}
		if (!image.width || !image.height) {
			return null;
		}

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let entry = this.#entries.get(image);
		if (!entry) {
			if (image instanceof RenderTargetImage) {
				return this.getRenderTargetTexture(image, isSmoothingEnabled);
			}
			if (image instanceof CompressedImage) {
				entry = this.createCompressedEntry(image, isSmoothingEnabled, isMipmapEnabled);
				this.#entries.set(image, entry);
			}
		}
		if (!entry) {
			const texture = webGL2RenderingContext.createTexture();
			this.bindTexture(texture);
			// 미리 푼 그림이 있으면 그것을 올린다. (ImageBitmap 은 UNPACK 설정을 보지 않고 지을 때의 설정을 따른다)
			// 남의 컨텍스트가 주인인 그림은 꺼내지 않고 그림 요소를 올린다. (주인이 올릴 비트맵을 닫지 않는다)
			const decodedImage = DecodedImageStore.take(image, webGL2RenderingContext);
			const isPremultiplyNeeded = decodedImage !== null && DecodedImageStore.isStraightAlpha(decodedImage);
			const isPremultiplied = isPremultiplyNeeded && this.uploadPremultipliedImage(texture, decodedImage);
			if (!isPremultiplied) {
				// 곱해 옮기지 못했으면(프로그램을 짓지 못하면) 그림 요소를 올린다.
				const uploadedImage = decodedImage !== null && !isPremultiplyNeeded ? decodedImage : image;
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
				webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, uploadedImage);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
			}
			if (decodedImage !== null) {
				decodedImage.close();
			}
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			entry = { texture: texture, isSmoothingApplied: !isSmoothingEnabled, isMipmapApplied: isMipmapEnabled, hasMipmap: false, isCompressed: false };
			this.#entries.set(image, entry);
		}
		if (entry.texture === null) {
			return null;
		}

		// 스무딩이나 밉맵 설정이 바뀌었으면 바인드 시점에 필터를 지연 재적용.
		// 이때만 묶는다. 그리기 위해 묶는 것은 그리는 쪽(Graphic)이 한다.
		if (entry.isSmoothingApplied !== isSmoothingEnabled || entry.isMipmapApplied !== isMipmapEnabled) {
			this.bindTexture(entry.texture);
			const filter = isSmoothingEnabled ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
			let minificationFilter = filter;
			if (isSmoothingEnabled && isMipmapEnabled && (entry.hasMipmap || !entry.isCompressed)) {
				if (!entry.hasMipmap) {
					webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_2D);
					entry.hasMipmap = true;
				}
				minificationFilter = webGL2RenderingContext.LINEAR_MIPMAP_LINEAR;
			}
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, minificationFilter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, filter);
			entry.isSmoothingApplied = isSmoothingEnabled;
			entry.isMipmapApplied = isMipmapEnabled;
		}

		return entry.texture;
	}

	//==============================================================================
	// 이미 올린 그림인지. (올리지 않고 본다)
	//==============================================================================
	/**
	 * @param { object } image
	 * @returns { boolean } 텍스처를 들고 있으면 참.
	 */
	hasTexture(image) {
		return this.#entries.has(image);
	}

	//==============================================================================
	// 그림의 텍스처를 지우고 잊기. (다시 그리면 다시 올린다, 실행 중 아틀라스가 옮긴 뒤 부른다)
	//==============================================================================
	/**
	 * @param { object } image
	 */
	releaseTexture(image) {
		const entry = this.#entries.get(image);
		if (entry === undefined) {
			return;
		}
		this.#entries.delete(image);
		this.getWebGL2RenderingContext().deleteTexture(entry.texture);
	}

	//==============================================================================
	// 압축 그림의 텍스처 짓기. (압축 꼴 그대로 모든 단계를 올린다, 색은 값 그대로 읽게 sRGB 형식을 쓰지 않는다)
	// - 기기가 받지 않는 꼴이면 까닭을 알리고 텍스처가 null 인 칸을 돌려준다. (프레임마다 다시 짓지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @param { CompressedImage } compressedImage 압축 그림.
	 * @param { boolean } isSmoothingEnabled 스무딩을 쓸지.
	 * @param { boolean } isMipmapEnabled 밉맵을 쓸지.
	 * @returns { object } 저장소의 칸. (거르기는 아직 걸지 않았다)
	 */
	createCompressedEntry(compressedImage, isSmoothingEnabled, isMipmapEnabled) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const compressedTexture = compressedImage.getCompressedTexture();
		let texture = webGL2RenderingContext.createTexture();
		this.bindTexture(texture);
		try {
			compressedTexture.uploadToBoundTexture(webGL2RenderingContext, false);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		}
		catch (error) {
			console.error(error.message);
			webGL2RenderingContext.deleteTexture(texture);
			texture = null;
		}
		return { texture: texture, isSmoothingApplied: !isSmoothingEnabled, isMipmapApplied: isMipmapEnabled, hasMipmap: compressedTexture.getLevelCount() > 1, isCompressed: true };
	}

	//==============================================================================
	// 렌더 타깃 그림의 텍스처 반환. (올리지 않고 타깃의 지금 텍스처를 준다, 스무딩이 바뀌었으면 거르기만 다시 건다)
	// - 다른 컨텍스트의 타깃, 지운 타깃, 컨텍스트를 잃기 전에 지은 타깃이면 null 이다.
	//==============================================================================
	/**
	 * @private
	 * @param { RenderTargetImage } renderTargetImage 렌더 타깃 그림.
	 * @param { boolean } isSmoothingEnabled 스무딩을 쓸지.
	 * @returns { WebGLTexture | null } 텍스처. (그릴 수 없으면 null)
	 */
	getRenderTargetTexture(renderTargetImage, isSmoothingEnabled) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const texture = renderTargetImage.getTexture();
		if (texture === null || renderTargetImage.getRenderTarget().getWebGL2RenderingContext() !== webGL2RenderingContext) {
			return null;
		}
		let entry = this.#entries.get(texture);
		if (!entry) {
			// 렌더 타깃의 텍스처는 LINEAR 로 짓는다. 쓸 수 있는 텍스처인지는 처음 한 번만 묻는다.
			entry = { isUsable: webGL2RenderingContext.isTexture(texture), isSmoothingApplied: true };
			this.#entries.set(texture, entry);
		}
		if (!entry.isUsable) {
			return null;
		}
		if (entry.isSmoothingApplied !== isSmoothingEnabled) {
			const filter = isSmoothingEnabled ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
			this.bindTexture(texture);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, filter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, filter);
			entry.isSmoothingApplied = isSmoothingEnabled;
		}
		return texture;
	}

	//==============================================================================
	// 알파를 곱하지 않은 그림을 곱해 텍스처에 올리기. (묶여 있는 텍스처에, 곧게 올린 임시 텍스처를 프레임버퍼로 그려 옮긴다)
	// - 바꾼 GL 상태(프레임버퍼, 뷰포트, 프로그램, 버텍스 어레이, 지금 유닛의 텍스처, 기능, 색 쓰기)는 모두 앞 상태로 되돌린다. (주인 Graphic 의 상태 기억과 어긋나지 않게)
	// - 끝나면 지금 유닛에 받은 텍스처가 묶여 있다. (곧게 올린 것과 같은 꼴 RGBA8, 밉맵 없음)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 올릴 텍스처. (지금 유닛에 묶여 있다)
	 * @param { ImageBitmap } straightImage 알파를 곱하지 않은 그림.
	 * @returns { boolean } 올렸으면 true. (프로그램을 짓지 못하면 false, 텍스처는 그대로다)
	 */
	uploadPremultipliedImage(texture, straightImage) {
		const program = this.getPremultiplyProgram();
		if (program === null) {
			return false;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const width = straightImage.width;
		const height = straightImage.height;
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, null);

		// 앞 상태 적기.
		const activeTextureUnit = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE) - webGL2RenderingContext.TEXTURE0;
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		const previousVertexArray = webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING);
		const previousDrawFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.DRAW_FRAMEBUFFER_BINDING);
		const previousReadFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.READ_FRAMEBUFFER_BINDING);
		const previousViewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const previousColorMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK);
		const capabilityList = PREMULTIPLY_DISABLED_CAPABILITY_NAME_LIST.map((capabilityName) => webGL2RenderingContext[capabilityName]);
		const enabledList = capabilityList.map((capability) => webGL2RenderingContext.isEnabled(capability));

		// 곧게 올린 임시 텍스처를 받은 텍스처에 곱해 그린다.
		const sourceTexture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sourceTexture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, straightImage);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		for (const capability of capabilityList) {
			webGL2RenderingContext.disable(capability);
		}
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.viewport(0, 0, width, height);
		webGL2RenderingContext.useProgram(program);
		webGL2RenderingContext.uniform1i(webGL2RenderingContext.getUniformLocation(program, "sourceImage"), activeTextureUnit);
		webGL2RenderingContext.bindVertexArray(this.#emptyVertexArray);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);

		// 앞 상태로 되돌리기.
		webGL2RenderingContext.bindVertexArray(previousVertexArray);
		webGL2RenderingContext.useProgram(previousProgram);
		webGL2RenderingContext.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
		webGL2RenderingContext.colorMask(previousColorMask[0], previousColorMask[1], previousColorMask[2], previousColorMask[3]);
		capabilityList.forEach((capability, capabilityIndex) => {
			if (enabledList[capabilityIndex]) {
				webGL2RenderingContext.enable(capability);
			}
		});
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, previousDrawFramebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousReadFramebuffer);
		webGL2RenderingContext.deleteFramebuffer(framebuffer);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		webGL2RenderingContext.deleteTexture(sourceTexture);
		return true;
	}

	//==============================================================================
	// 알파를 곱해 옮기는 프로그램. (처음 부를 때 짓고 둔다, 짓지 못하면 null)
	//==============================================================================
	/**
	 * @returns { WebGLProgram | null }
	 */
	getPremultiplyProgram() {
		if (this.#premultiplyProgram !== undefined) {
			return this.#premultiplyProgram;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const compileShader = (shaderType, shaderSource) => {
			const shader = webGL2RenderingContext.createShader(shaderType);
			webGL2RenderingContext.shaderSource(shader, shaderSource);
			webGL2RenderingContext.compileShader(shader);
			return shader;
		};
		const vertexShader = compileShader(webGL2RenderingContext.VERTEX_SHADER, PREMULTIPLY_VERTEX_SHADER_SOURCE);
		const fragmentShader = compileShader(webGL2RenderingContext.FRAGMENT_SHADER, PREMULTIPLY_FRAGMENT_SHADER_SOURCE);
		const program = webGL2RenderingContext.createProgram();
		webGL2RenderingContext.attachShader(program, vertexShader);
		webGL2RenderingContext.attachShader(program, fragmentShader);
		webGL2RenderingContext.linkProgram(program);
		webGL2RenderingContext.deleteShader(vertexShader);
		webGL2RenderingContext.deleteShader(fragmentShader);
		const isLinked = webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.LINK_STATUS) === true;
		if (!isLinked) {
			webGL2RenderingContext.deleteProgram(program);
			this.#premultiplyProgram = null;
			return null;
		}
		this.#premultiplyProgram = program;
		this.#emptyVertexArray = webGL2RenderingContext.createVertexArray();
		return program;
	}

	//==============================================================================
	// 텍스처 묶기. (받은 묶는 함수가 있으면 그것으로)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture
	 */
	bindTexture(texture) {
		const textureBinder = this.#textureBinder;
		if (textureBinder) {
			textureBinder(texture);
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext }
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}
}
