import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, TitleStrategy, provideRouter } from '@angular/router';
import { BRAND } from '@hg/models';
import { AdminTitleStrategy } from './admin-title';

@Component({ template: '' })
class Blank {}

// Audit A-01: tab titles were the screen name only ("מוצרים"), so the tab did not say which site it was.
describe('AdminTitleStrategy', () => {
  it('titles every screen "<screen> · ניהול <brand>", and the brand alone without a route title', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'products', component: Blank, title: 'מוצרים' },
          { path: 'none', component: Blank },
        ]),
        { provide: TitleStrategy, useClass: AdminTitleStrategy },
      ],
    });
    const router = TestBed.inject(Router);
    const title = TestBed.inject(Title);
    await router.navigateByUrl('/products');
    expect(title.getTitle()).toBe(`מוצרים · ניהול ${BRAND.name}`);
    await router.navigateByUrl('/none');
    expect(title.getTitle()).toBe(`ניהול ${BRAND.name}`);
  });
});
