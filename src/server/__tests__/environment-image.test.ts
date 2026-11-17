import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleEnvironmentImage } from '../environment-image.js'

afterEach(() => vi.unstubAllGlobals())

function request(body: unknown): Request {
  return new Request('http://localhost/api/environment-image', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function wikimediaResponse(pages: unknown): Response {
  return new Response(JSON.stringify({ query: { pages } }), { status: 200 })
}

describe('environment image', () => {
  it('返回 Wikimedia 大图、许可和来源页', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          wikimediaResponse({
            '1': {
              title: 'File:Singapore Indoor Stadium.jpg',
              imageinfo: [
                {
                  thumburl: 'https://upload.wikimedia.org/singapore.jpg',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Singapore',
                  width: 1600,
                  height: 1000,
                  extmetadata: {
                    LicenseShortName: { value: 'CC BY-SA 4.0' },
                    Artist: { value: '<a>Photographer</a>' },
                  },
                },
              ],
            },
          }),
        ),
      ),
    )
    const response = await handleEnvironmentImage(request({ query: 'Singapore Indoor Stadium' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      image: {
        url: 'https://upload.wikimedia.org/singapore.jpg',
        license: 'CC BY-SA 4.0',
        author: 'Photographer',
      },
    })
  })

  it('非法来源 URL 被拒绝', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          wikimediaResponse({
            '1': {
              title: 'x',
              imageinfo: [{ thumburl: 'https://evil.example.com/x.jpg', width: 1600 }],
            },
          }),
        ),
      ),
    )
    const response = await handleEnvironmentImage(request({ query: 'x' }))
    expect(response.status).toBe(404)
  })

  it('空 query 被拒绝', async () => {
    expect((await handleEnvironmentImage(request({ query: '' }))).status).toBe(400)
  })
})
