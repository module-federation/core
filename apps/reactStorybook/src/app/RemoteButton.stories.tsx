import React, { Suspense } from 'react';
import type { Meta, StoryFn } from '@storybook/react-webpack5';

// @ts-ignore
const LazyButton = React.lazy(() => import('reactRemoteUI/Button'));

const Button = (props: any) => (
  <Suspense fallback={<p>Please wait...</p>}>
    <LazyButton {...props} />
  </Suspense>
);

export default {
  title: 'Remote/Button',
  component: Button,
  argTypes: {
    variant: { control: 'select', options: ['primary', 'secondary'] },
  },
} as Meta;

const Template: StoryFn = (args) => <Button {...args} />;

export const Primary: StoryFn = Template.bind({});
Primary.args = {
  variant: 'primary',
  children: <div>Button primary</div>,
};

export const Secondary: StoryFn = Template.bind({});
Secondary.args = {
  variant: 'secondary',
  children: 'Button secondary',
};
