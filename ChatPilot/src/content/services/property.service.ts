import { Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common'
import { ConfigsService } from 'src/config/config.service'
import { trustedMediaUrl, trySignCompanyMedia } from 'src/common/trusted-media'
import { PrismaService } from 'src/prisma/prisma.service'
import { UpsertPropertyDto } from '../dto/property.dto'

@Injectable()
export class PropertyService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly configsService?: ConfigsService,
  ) {}

  async list(companyId: number, status?: string) {
    const properties = await this.prisma.properties.findMany({
      where: { company_id: companyId, ...(status ? { status } : {}) },
      orderBy: { id: 'desc' },
    })
    return properties.map(property => this.withPreviewUrls(property))
  }

  async detail(companyId: number, propertyId: number) {
    const property = await this.prisma.properties.findFirst({
      where: { id: propertyId, company_id: companyId },
    })
    if (!property) throw new NotFoundException('Property not found')
    return this.withPreviewUrls(property)
  }

  async create(companyId: number, dto: UpsertPropertyDto) {
    await this.assertOwnedMedia(companyId, dto)
    const property = await this.prisma.properties.create({
      data: { company_id: companyId, ...this.toData(dto) },
    })
    return this.withPreviewUrls(property)
  }

  async update(companyId: number, propertyId: number, dto: UpsertPropertyDto) {
    await this.detail(companyId, propertyId)
    await this.assertOwnedMedia(companyId, dto)
    const property = await this.prisma.properties.update({
      where: { id: propertyId, company_id: companyId },
      data: { ...this.toData(dto), manually_edited_at: new Date() },
    })
    return this.withPreviewUrls(property)
  }

  async remove(companyId: number, propertyId: number) {
    const deleted = await this.prisma.properties.deleteMany({
      where: { id: propertyId, company_id: companyId },
    })
    if (deleted.count !== 1) throw new NotFoundException('Property not found')
    return { deleted: true }
  }

  private withPreviewUrls<T extends { company_id: number; image_urls?: string | null }>(property: T) {
    const urls = this.mediaUrls(property.image_urls)
    const secret = this.configsService?.chatPilotApiKey
    const previews = urls.flatMap(url => {
      const preview = trySignCompanyMedia(url, property.company_id, secret)
      return preview ? [preview] : []
    })
    return { ...property, preview_image_urls: previews }
  }

  private mediaUrls(value?: string | null): string[] {
    if (!value) return []
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed.filter((url): url is string => typeof url === 'string')
    } catch {}
    return value.split(/[\n,]/).map(url => url.trim()).filter(Boolean)
  }

  private async assertOwnedMedia(companyId: number, dto: UpsertPropertyDto) {
    const images = [...new Set(this.mediaUrls(dto.image_urls))]
    const videos = dto.video_url ? [dto.video_url] : []
    const urls = [...images, ...videos]
    if (!urls.length) return
    if (urls.length > 50) throw new UnprocessableEntityException('Too many property media items')
    for (const url of urls) trustedMediaUrl(url, companyId)
    const assets = await this.prisma.company_assets.findMany({
      where: { company_id: companyId, file_url: { in: urls } },
      select: { file_url: true, file_type: true },
    })
    if (images.some(url => !assets.some(asset => asset.file_url === url && asset.file_type === 'image')) ||
        videos.some(url => !assets.some(asset => asset.file_url === url && asset.file_type === 'video'))) {
      throw new UnprocessableEntityException('Select media from your company media library')
    }
  }

  private toData(dto: UpsertPropertyDto) {
    return {
      title: dto.title,
      description: dto.description ?? null,
      property_type: dto.property_type ?? null,
      location: dto.location ?? null,
      state: dto.state ?? null,
      price: dto.price === undefined ? null : BigInt(dto.price),
      price_max: dto.price_max === undefined ? null : BigInt(dto.price_max),
      currency: dto.currency ?? 'NGN',
      size_sqm: dto.size_sqm ?? null,
      bedrooms: dto.bedrooms ?? null,
      bathrooms: dto.bathrooms ?? null,
      title_document: dto.title_document ?? null,
      payment_plan: dto.payment_plan ?? null,
      features: dto.features ?? null,
      image_urls: dto.image_urls ?? null,
      video_url: dto.video_url ?? null,
      status: dto.status ?? 'available',
    }
  }
}
